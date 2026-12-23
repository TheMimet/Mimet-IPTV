/**
 * Mimet subtitle search: a thin relay to the OpenSubtitles REST API, so
 * the API key stays on Vercel and the TV/PC/phone need no account.
 *
 *   GET ?q=&type=movie|episode&year=&tmdb=&season=&episode=&lang=tr,en
 *       -> { items: [{ id, name, language, downloads, hearingImpaired, trusted }] }
 *   GET ?file=<file id>  -> the subtitle file (SRT, UTF-8)
 *
 * Environment: OPENSUBTITLES_API_KEY (required), OPENSUBTITLES_USERNAME
 * and OPENSUBTITLES_PASSWORD (optional: 20 downloads a day instead of 5).
 * Without a key every call answers 503 and the apps say so.
 */
const API = 'https://api.opensubtitles.com/api/v1';
const AGENT = 'MimetIPTV v1.0';
const HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Cache-Control': 'no-store',
};

function answer(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
    });
}

function apiHeaders(token) {
    return {
        'Api-Key': process.env.OPENSUBTITLES_API_KEY,
        'User-Agent': AGENT,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
}

let session = { token: '', base: API, until: 0 };

/** A login token when an account is set; reused for 12 hours. */
async function login() {
    const username = process.env.OPENSUBTITLES_USERNAME;
    const password = process.env.OPENSUBTITLES_PASSWORD;
    if (!username || !password) return { token: '', base: API };
    if (session.token && Date.now() < session.until) return session;
    const reply = await fetch(`${API}/login`, {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({ username, password }),
    });
    if (!reply.ok) return { token: '', base: API };
    const body = await reply.json();
    session = {
        token: body.token || '',
        base: body.base_url ? `https://${body.base_url}/api/v1` : API,
        until: Date.now() + 12 * 3600 * 1000,
    };
    return session;
}

const clean = (value, pattern) =>
    typeof value === 'string' && pattern.test(value) ? value : '';

export function searchParams(url) {
    const get = (key) => url.searchParams.get(key) ?? '';
    const type = get('type') === 'episode' ? 'episode' : 'movie';
    const params = {
        languages:
            clean(
                get('lang'),
                /^[a-z]{2}(-[a-z]{2})?(,[a-z]{2}(-[a-z]{2})?)*$/i
            ) || 'tr,en',
        query: get('q').slice(0, 120),
        type,
    };
    const tmdb = clean(get('tmdb'), /^\d{1,9}$/);
    if (tmdb) params[type === 'episode' ? 'parent_tmdb_id' : 'tmdb_id'] = tmdb;
    if (tmdb) delete params.query;
    const year = clean(get('year'), /^(19|20)\d{2}$/);
    if (year && type === 'movie') params.year = year;
    const season = clean(get('season'), /^\d{1,3}$/);
    const episode = clean(get('episode'), /^\d{1,4}$/);
    if (type === 'episode' && season) params.season_number = season;
    if (type === 'episode' && episode) params.episode_number = episode;
    // OpenSubtitles asks for sorted, lower-case parameters (no redirect).
    return Object.keys(params)
        .sort()
        .map(
            (key) =>
                `${key}=${encodeURIComponent(String(params[key]).toLowerCase())}`
        )
        .join('&');
}

const words = (text) =>
    String(text || '')
        .toLowerCase()
        .replace(/ı/g, 'i')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);

/**
 * How well an entry names the title asked for: 2 the film itself, 1 every
 * word is there, 0 another one. OpenSubtitles also answers with titles that
 * share only a word or two.
 */
function closeness(entry, asked) {
    if (!asked.length) return 0;
    const a = entry?.attributes ?? {};
    const film = a.feature_details ?? {};
    const names = [film.title, film.movie_name, film.parent_title].map(words);
    if (names.some((name) => name.join(' ') === asked.join(' '))) return 2;
    // One or two words also turn up in uploaders' notes; that proves nothing.
    if (asked.length < 3) return 0;
    const known = new Set([...names.flat(), ...words(a.release)]);
    return asked.every((word) => known.has(word)) ? 1 : 0;
}

export function results(body, languages, title = '') {
    const asked = words(title);
    const order = languages.split(',');
    const all = Array.isArray(body?.data) ? body.data : [];
    // Three words or more found together are surely the film: the rest goes.
    // A shorter title only moves up, since a Turkish name ("Baslangic") may
    // belong to one film and still be meant for another ("Inception").
    const sure =
        asked.length > 2 && all.some((entry) => closeness(entry, asked) > 0);
    const close = new Map();
    const items = all
        .filter((entry) => !sure || closeness(entry, asked) > 0)
        .map((entry) => {
            const a = entry?.attributes ?? {};
            const file = Array.isArray(a.files) ? a.files[0] : undefined;
            if (file) close.set(String(file.file_id), closeness(entry, asked));
            return file?.file_id
                ? {
                      id: String(file.file_id),
                      name: String(a.release || file.file_name || '').slice(
                          0,
                          160
                      ),
                      language: String(a.language || ''),
                      downloads: Number(a.download_count) || 0,
                      hearingImpaired: !!a.hearing_impaired,
                      trusted: !!a.from_trusted || !!a.moviehash_match,
                  }
                : undefined;
        })
        .filter(Boolean);
    const rank = (item) => {
        const index = order.indexOf(item.language);
        return index < 0 ? order.length : index;
    };
    return items
        .sort(
            (a, b) =>
                close.get(b.id) - close.get(a.id) ||
                rank(a) - rank(b) ||
                b.downloads - a.downloads
        )
        .slice(0, 25);
}

async function search(url) {
    const query = searchParams(url);
    if (!/(query=.|tmdb_id=)/.test(query))
        return answer(400, { error: 'query' });
    const reply = await fetch(`${API}/subtitles?${query}`, {
        headers: apiHeaders(),
    });
    if (reply.status === 429) return answer(429, { error: 'rate' });
    if (!reply.ok) return answer(502, { error: 'search' });
    const languages = /languages=([^&]*)/.exec(query)?.[1] ?? 'tr,en';
    return answer(200, {
        items: results(
            await reply.json(),
            decodeURIComponent(languages),
            // An id already names the film.
            /tmdb_id=/.test(query) ? '' : (url.searchParams.get('q') ?? '')
        ),
    });
}

async function download(file) {
    const account = await login();
    const reply = await fetch(`${account.base}/download`, {
        method: 'POST',
        headers: apiHeaders(account.token),
        body: JSON.stringify({ file_id: Number(file), sub_format: 'srt' }),
    });
    if (reply.status === 406 || reply.status === 429)
        return answer(429, { error: 'quota' });
    if (!reply.ok) return answer(502, { error: 'download' });
    const { link } = await reply.json();
    if (typeof link !== 'string' || !/^https:\/\//.test(link))
        return answer(502, { error: 'link' });
    const subtitle = await fetch(link);
    if (!subtitle.ok) return answer(502, { error: 'file' });
    return new Response(await subtitle.text(), {
        status: 200,
        headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' },
    });
}

async function handle(request) {
    if (request.method === 'OPTIONS')
        return new Response(null, { status: 204, headers: HEADERS });
    if (request.method !== 'GET') return answer(405, { error: 'method' });
    if (!process.env.OPENSUBTITLES_API_KEY)
        return answer(503, { error: 'not-configured' });
    const url = new URL(request.url);
    const file = clean(url.searchParams.get('file') ?? '', /^\d{1,12}$/);
    try {
        return file ? await download(file) : await search(url);
    } catch {
        return answer(502, { error: 'unreachable' });
    }
}

export const GET = handle;
export const OPTIONS = handle;
