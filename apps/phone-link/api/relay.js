/**
 * Mimet remote detour: some networks cannot send to the relay (ntfy.sh)
 * themselves. The phone, the TV and the PC then ask here, and this service
 * passes the sealed message on, or reads the answers.
 *
 *   POST ?t=<topic>            body: one sealed message -> the relay's answer
 *   GET  ?t=<topic>[,<topic>]&since=<seconds or message id>
 *                              -> the relay's messages, one JSON line each
 *
 * Only topics of the TV remote and the stream guard pass, so this is no open door to the relay.
 * Nothing is kept here and nothing can be read: the seal stays closed.
 * `why` says what the device ran into, for the log.
 */
const TOPIC = /^mimet-r[cgs]-[0-9a-f]{28}$/;
const MAX_TOPICS = 16;
/** The relay's own limit for one message. */
const MAX_BODY = 4096;
const TIMEOUT_MS = 8000;

const HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
};

function answer(status, text) {
    return new Response(text, { status, headers: HEADERS });
}

async function handle(request) {
    if (request.method === 'OPTIONS') return answer(204, null);
    const { searchParams } = new URL(request.url);
    const topics = (searchParams.get('t') || '').split(',');
    const since = searchParams.get('since') || '30s';
    const post = request.method === 'POST';
    if (!post && request.method !== 'GET') return answer(405, 'method');
    if (
        topics.length > (post ? 1 : MAX_TOPICS) ||
        !topics.every((topic) => TOPIC.test(topic)) ||
        !/^[A-Za-z0-9]{1,20}$/.test(since)
    )
        return answer(400, 'topic');
    const body = post ? await request.text() : undefined;
    if (post && (!body || body.length > MAX_BODY)) return answer(400, 'body');
    const relay = process.env.MIMET_RELAY || 'https://ntfy.sh';
    const reply = await fetch(
        post
            ? `${relay}/${topics[0]}`
            : `${relay}/${topics.join(',')}/json?poll=1&since=${since}`,
        {
            method: request.method,
            body,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        }
    );
    const text = await reply.text();
    const lines = post ? 1 : text.split('\n').filter((l) => l.trim()).length;
    // Most polls find nothing; only those that say something are noted.
    if (post || lines || !reply.ok) note(request, reply.status, lines);
    return answer(reply.status, text);
}

function note(request, status, lines) {
    const agent = request.headers.get('user-agent') || '';
    const app = agent.match(/(?:Electron|IPTVnator)\/[\d.]+|Web0S/) || [
        'other',
    ];
    const why = new URL(request.url).searchParams.get('why') || '';
    console.log(
        `relay ${request.method} ${app[0]} status=${status} lines=${lines} why=${why.replace(/[^\w-]/g, '').slice(0, 20)}`
    );
}

async function safely(request) {
    try {
        return await handle(request);
    } catch (error) {
        console.error('relay detour failed', error && error.message);
        return answer(502, 'relay');
    }
}

export const GET = safely;
export const POST = safely;
export const OPTIONS = safely;
