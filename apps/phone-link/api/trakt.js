/**
 * Mimet Trakt bridge. One private blob per Xtream account
 * (trakt/<account>.json) holds the Trakt connection and the last list.
 *
 *   GET  ?a=<account>                    what was watched on Trakt
 *   POST {a, op: 'start'}                a code to type at trakt.tv/activate
 *   POST {a, op: 'poll', device}         connected yet?
 *   POST {a, op: 'disconnect'}           forget the connection
 *
 * Needs TRAKT_CLIENT_ID (the owner's Trakt API app). Apps made since
 * October 2026 get no secret (device sign-in needs only the id), so
 * TRAKT_CLIENT_SECRET is sent only where one is set.
 * Rules in _trakt-core.js; the client is
 * libs/shared/interfaces/src/lib/trakt-watched.ts.
 */
import { del, get, put } from '@vercel/blob';
import { validAccount } from './_watch-core.js';
import {
    TRAKT_API,
    TRANSLATIONS_PER_READ,
    activityStamp,
    compactList,
    missingTranslations,
    needsRefresh,
    pollState,
    readTraktDoc,
    tokenFrom,
    traktReply,
    turkishTitle,
} from './_trakt-core.js';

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

function keys() {
    const id = process.env.TRAKT_CLIENT_ID || '';
    const secret = process.env.TRAKT_CLIENT_SECRET || '';
    return id ? { id, secret } : null;
}

/** The app's ids for an /oauth body; the secret only when there is one. */
function client(app) {
    return app.secret
        ? { client_id: app.id, client_secret: app.secret }
        : { client_id: app.id };
}

async function trakt(app, path, { token, body } = {}) {
    const response = await fetch(`${TRAKT_API}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'MimetIPTV/1.0',
            'trakt-api-version': '2',
            'trakt-api-key': app.id,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try {
        data = await response.json();
    } catch {
        data = null;
    }
    return { status: response.status, data };
}

async function load(pathname) {
    const result = await get(pathname, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200) return readTraktDoc(null);
    try {
        return readTraktDoc(
            JSON.parse(await new Response(result.stream).text())
        );
    } catch {
        return readTraktDoc(null);
    }
}

async function save(pathname, doc) {
    await put(pathname, JSON.stringify(doc), {
        access: 'private',
        contentType: 'application/json',
        addRandomSuffix: false,
        allowOverwrite: true,
    });
}

/** A usable access token, refreshed when it is about to run out. */
async function freshToken(app, doc, now) {
    if (!needsRefresh(doc.token, now)) return { token: doc.token.access };
    const { status, data } = await trakt(app, '/oauth/token', {
        body: {
            refresh_token: doc.token.refresh,
            ...client(app),
            grant_type: 'refresh_token',
        },
    });
    const token = status === 200 ? tokenFrom(data, now) : null;
    if (token) {
        doc.token = token;
        return { token: token.access, changed: true };
    }
    // Still valid for a while: use it and try again next time.
    if (doc.token.expires > now) return { token: doc.token.access };
    return { token: null };
}

async function translate(app, token, missing, doc) {
    const batch = missing.slice(0, TRANSLATIONS_PER_READ);
    for (let index = 0; index < batch.length; index += 8) {
        await Promise.all(
            batch.slice(index, index + 8).map(async ({ kind, id }) => {
                const { status, data } = await trakt(
                    app,
                    `/${kind}/${id}/translations/tr`,
                    { token }
                );
                if (status === 200 || status === 404)
                    doc.tr[`${kind[0]}${id}`] = turkishTitle(data);
            })
        );
    }
    return missing.length > batch.length;
}

async function watched(app, pathname, now) {
    const doc = await load(pathname);
    if (!doc.token) return answer(200, traktReply(doc, now));
    const { token, changed } = await freshToken(app, doc, now);
    if (!token) {
        // The user removed the app on Trakt: show "not connected".
        await del(pathname).catch(() => undefined);
        return answer(200, { connected: false, expired: true });
    }
    const activity = await trakt(app, '/sync/last_activities', { token });
    if (activity.status === 401) {
        await del(pathname).catch(() => undefined);
        return answer(200, { connected: false, expired: true });
    }
    const stamp = activityStamp(activity.data);
    if (stamp && stamp === doc.activity && doc.list) {
        if (changed) await save(pathname, doc);
        return answer(200, traktReply(doc, now));
    }
    const [movies, shows] = await Promise.all([
        trakt(app, '/sync/watched/movies', { token }),
        trakt(app, '/sync/watched/shows', { token }),
    ]);
    if (movies.status !== 200 || shows.status !== 200)
        return answer(200, traktReply(doc, now, { stale: true }));
    const missing = missingTranslations(movies.data, shows.data, doc.tr);
    const partial = await translate(app, token, missing, doc);
    doc.list = compactList(movies.data, shows.data, doc.tr);
    // Unfinished titles: read the lists again next time.
    doc.activity = partial ? '' : stamp;
    await save(pathname, doc);
    return answer(200, traktReply(doc, now, partial ? { partial: true } : {}));
}

async function start(app) {
    const { status, data } = await trakt(app, '/oauth/device/code', {
        body: { client_id: app.id },
    });
    if (status !== 200 || !data || !data.device_code)
        return answer(502, { error: 'trakt' });
    return answer(200, {
        code: data.user_code,
        url: data.verification_url,
        device: data.device_code,
        interval: Number(data.interval) || 5,
        expires: Number(data.expires_in) || 600,
    });
}

async function poll(app, pathname, device, now) {
    if (typeof device !== 'string' || !device || device.length > 200)
        return answer(400, { error: 'device' });
    const { status, data } = await trakt(app, '/oauth/device/token', {
        body: { code: device, ...client(app) },
    });
    const state = pollState(status);
    if (state !== 'connected') return answer(200, { state });
    const token = tokenFrom(data, now);
    if (!token) return answer(200, { state: 'expired' });
    const doc = readTraktDoc(null);
    doc.token = token;
    const settings = await trakt(app, '/users/settings', {
        token: token.access,
    });
    const user = settings.data && settings.data.user;
    doc.user = (user && (user.name || user.username)) || '';
    await save(pathname, doc);
    return answer(200, { state, user: doc.user });
}

async function disconnect(app, pathname) {
    const doc = await load(pathname);
    if (doc.token)
        await trakt(app, '/oauth/revoke', {
            body: {
                token: doc.token.access,
                ...client(app),
            },
        }).catch(() => undefined);
    await del(pathname).catch(() => undefined);
    return answer(200, { connected: false });
}

async function handle(request) {
    if (request.method === 'OPTIONS')
        return new Response(null, { status: 204, headers: HEADERS });
    const app = keys();
    if (!app) return answer(503, { error: 'not-configured' });
    const now = Date.now();
    if (request.method === 'GET') {
        const account = new URL(request.url).searchParams.get('a');
        if (!validAccount(account)) return answer(400, { error: 'account' });
        return watched(app, `trakt/${account}.json`, now);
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
    const pathname = `trakt/${body.a}.json`;
    if (body.op === 'start') return start(app);
    if (body.op === 'poll') return poll(app, pathname, body.device, now);
    if (body.op === 'disconnect') return disconnect(app, pathname);
    return answer(400, { error: 'op' });
}

async function safely(request) {
    try {
        return await handle(request);
    } catch (error) {
        console.error('trakt bridge failed', error && error.message);
        return answer(503, { error: 'unavailable' });
    }
}

export const GET = safely;
export const POST = safely;
export const OPTIONS = safely;
