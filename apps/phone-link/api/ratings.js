/**
 * Mimet critic scores: Rotten Tomatoes Tomatometer (critics) and Popcornmeter
 * (audience) for a film or series, so the TV/PC/phone detail pages can show
 * them without calling Rotten Tomatoes themselves (no CORS, no key).
 *
 *   GET ?type=movie|tv&tmdb=<TMDB id>&title=&year=
 *       -> { found: true, critics: 87, audience: 91, certified: true,
 *            url: 'https://www.rottentomatoes.com/m/inception' }
 *       -> { found: false }
 *
 * Lookup: Wikidata maps the TMDB id to the Rotten Tomatoes page (P1258);
 * without one, the Rotten Tomatoes search page is matched by title and year.
 * Optional OMDB_API_KEY: when Rotten Tomatoes can't be read, the OMDb
 * Tomatometer (critics only) is used for titles Wikidata knows an IMDb id of.
 * Answers are cached by the Vercel CDN for a week.
 */
export const RT = 'https://www.rottentomatoes.com';
export const BROWSER =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
export const AGENT = 'MimetIPTV/1.0 (personal IPTV player; critic scores)';
export const HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

function answer(status, body, cache, days = 7) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...HEADERS,
            'Content-Type': 'application/json',
            'Cache-Control': cache
                ? `public, max-age=3600, s-maxage=${days * 86400}, stale-while-revalidate=86400`
                : 'no-store',
        },
    });
}

export async function getText(url, headers, ms = 6000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
        const reply = await fetch(url, {
            headers,
            signal: controller.signal,
            redirect: 'follow',
        });
        if (!reply.ok) return { status: reply.status, text: '' };
        return { status: reply.status, text: await reply.text() };
    } catch {
        return { status: 0, text: '' };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Wikidata: TMDB id -> Rotten Tomatoes path ("m/inception"), IMDb id, the
 * English title and release year. ok=false when Wikidata did not answer.
 */
export async function wikidataIds(type, tmdb) {
    const property = type === 'tv' ? 'P4983' : 'P4947';
    const query = `SELECT ?rt ?imdb ?label ?date WHERE { ?item wdt:${property} "${tmdb}" . OPTIONAL { ?item wdt:P1258 ?rt } OPTIONAL { ?item wdt:P345 ?imdb } OPTIONAL { ?item rdfs:label ?label FILTER(LANG(?label) = "en") } OPTIONAL { ?item wdt:P577 ?date } } LIMIT 20`;
    const { text } = await getText(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`,
        { 'User-Agent': AGENT, Accept: 'application/sparql-results+json' },
        5000
    );
    return readWikidata(type, text);
}

export function readWikidata(type, text) {
    const ids = { ok: false, rt: '', imdb: '', label: '', year: '' };
    try {
        const rows = JSON.parse(text).results.bindings;
        ids.ok = true;
        for (const row of rows) {
            const rt = row.rt?.value ?? '';
            const prefix = type === 'tv' ? 'tv/' : 'm/';
            if (!ids.rt && rt.startsWith(prefix) && /^[\w/-]+$/.test(rt))
                ids.rt = rt.split('/').slice(0, 2).join('/');
            if (!ids.imdb && /^tt\d+$/.test(row.imdb?.value ?? ''))
                ids.imdb = row.imdb.value;
            if (!ids.label && row.label?.value)
                ids.label = String(row.label.value).slice(0, 120);
            const year = (String(row.date?.value ?? '').match(/^\+?(\d{4})/) ??
                [])[1];
            if (year && (!ids.year || year < ids.year)) ids.year = year;
        }
    } catch {
        /* no answer: the caller treats it as a temporary failure */
    }
    return ids;
}

/**
 * Wikidata full-text search over titles in every language (finds "Yellow
 * Letters" from "Sarı Zarflar" or "Gelbe Briefe"): the Rotten Tomatoes path
 * of the one item released within a year of `year`, or of the only item
 * found when there is no year.
 */
export async function wikidataSearch(type, name, year) {
    const term = name.replace(/["\\]/g, ' ').trim();
    if (!term) return { ok: true, rt: '' };
    const query = `SELECT ?item ?rt ?date WHERE { SERVICE wikibase:mwapi { bd:serviceParam wikibase:api "Search"; wikibase:endpoint "www.wikidata.org"; mwapi:srsearch "${term} haswbstatement:P1258"; mwapi:srlimit "8" . ?item wikibase:apiOutputItem mwapi:title . } ?item wdt:P1258 ?rt . OPTIONAL { ?item wdt:P577 ?date } } LIMIT 40`;
    const { text } = await getText(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`,
        { 'User-Agent': AGENT, Accept: 'application/sparql-results+json' },
        5000
    );
    return pickWikidataSearch(type, text, year);
}

export function pickWikidataSearch(type, text, year) {
    const prefix = type === 'tv' ? 'tv/' : 'm/';
    const items = new Map();
    try {
        for (const row of JSON.parse(text).results.bindings) {
            const rt = row.rt?.value ?? '';
            if (!rt.startsWith(prefix) || !/^[\w/-]+$/.test(rt)) continue;
            const item = items.get(row.item.value) ?? {
                rt: rt.split('/').slice(0, 2).join('/'),
                years: [],
            };
            const date = (String(row.date?.value ?? '').match(/^\+?(\d{4})/) ??
                [])[1];
            if (date) item.years.push(Number(date));
            items.set(row.item.value, item);
        }
    } catch {
        return { ok: false, rt: '' };
    }
    const all = Array.from(items.values());
    const near = year
        ? all.filter((item) =>
              item.years.some((date) => Math.abs(date - Number(year)) <= 1)
          )
        : all;
    return { ok: true, rt: near.length === 1 ? near[0].rt : '' };
}

/**
 * Titles to search for, best first: Wikidata's English title, the IPTV
 * title, then each half of a bilingual "Turkish - German" title.
 */
export function searchTitles(label, title) {
    const titles = [label, title, ...String(title ?? '').split(/\s+[-–|/]\s+/)];
    const seen = new Set();
    return titles
        .map((entry) => String(entry ?? '').trim())
        .filter((entry) => {
            const key = normalTitle(entry);
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .slice(0, 3);
}

export const percent = (value) => {
    const number = Number(String(value ?? '').replace('%', ''));
    return Number.isFinite(number) &&
        number >= 0 &&
        number <= 100 &&
        String(value ?? '').trim() !== ''
        ? Math.round(number)
        : undefined;
};

export const decode = (text) =>
    text
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&#x27;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

/** Scores from a Rotten Tomatoes title page (several page layouts). */
export function parseTitlePage(html) {
    const scores = {};
    const card = html.match(
        /<script[^>]*id="media-scorecard-json"[^>]*>([\s\S]*?)<\/script>/
    );
    if (card) {
        try {
            const data = JSON.parse(card[1]);
            // Newer pages carry only scorePercent ("86%").
            scores.critics = percent(
                data.criticsScore?.score ?? data.criticsScore?.scorePercent
            );
            scores.audience = percent(
                data.audienceScore?.score ?? data.audienceScore?.scorePercent
            );
            if (scores.critics !== undefined)
                scores.certified = data.criticsScore?.certified === true;
        } catch {
            /* try the other layouts */
        }
    }
    if (scores.critics === undefined) {
        const board = html.match(/tomatometerscore="(\d{1,3})"/i);
        if (board) scores.critics = percent(board[1]);
    }
    if (scores.audience === undefined) {
        const board = html.match(/audiencescore="(\d{1,3})"/i);
        if (board) scores.audience = percent(board[1]);
    }
    if (scores.critics === undefined) {
        for (const block of html.matchAll(
            /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g
        )) {
            try {
                const value = JSON.parse(block[1])?.aggregateRating;
                if (value?.name === 'Tomatometer' || value?.ratingValue)
                    scores.critics = percent(value.ratingValue);
            } catch {
                /* ignore */
            }
            if (scores.critics !== undefined) break;
        }
    }
    if (scores.certified === undefined && scores.critics !== undefined)
        scores.certified =
            /certified[-_ ]fresh/i.test(
                html.slice(0, 400000).match(/score-icon-critics[^>]*>/)?.[0] ??
                    ''
            ) || /"certifiedFresh"\s*:\s*true/.test(html);
    return scores;
}

export const normalTitle = (title) =>
    String(title ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .replace(/&/g, ' and ')
        .replace(/^the\s+|,\s*the$/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

/** The best search-page row for this title and year ("m/..." or "tv/..."). */
export function pickSearchResult(html, type, title, year) {
    const wanted = type === 'tv' ? 'tvSeries' : 'movie';
    const section = html.match(
        new RegExp(
            `<search-page-result[^>]*type="${wanted}"[^>]*>([\\s\\S]*?)</search-page-result>`
        )
    );
    if (!section) return '';
    const want = normalTitle(title);
    const rows = [];
    for (const row of section[1].matchAll(
        /<search-page-media-row([^>]*)>([\s\S]*?)<\/search-page-media-row>/g
    )) {
        const link = row[2].match(
            /href="https:\/\/www\.rottentomatoes\.com\/((?:m|tv)\/[\w-]+)"[^>]*slot="title"[^>]*>([^<]*)</
        );
        if (!link) continue;
        const rowYear = Number(
            (row[1].match(/(?:release-?year|start-?year)="(\d{4})"/) ?? [])[1]
        );
        rows.push({
            path: link[1],
            title: normalTitle(decode(link[2])),
            year: rowYear,
        });
    }
    const near = (row) =>
        !year || !row.year || Math.abs(row.year - Number(year)) <= 1;
    const match =
        rows.find((row) => row.title === want && near(row)) ??
        (year ? undefined : rows.find((row) => row.title === want));
    return match?.path ?? '';
}

async function omdbCritics(imdb) {
    const key = process.env.OMDB_API_KEY;
    if (!key || !imdb) return undefined;
    const { text } = await getText(
        `https://www.omdbapi.com/?i=${imdb}&apikey=${encodeURIComponent(key)}`,
        { 'User-Agent': AGENT },
        5000
    );
    try {
        const rating = (JSON.parse(text).Ratings ?? []).find(
            (entry) => entry.Source === 'Rotten Tomatoes'
        );
        return percent(rating?.Value);
    } catch {
        return undefined;
    }
}

export async function lookup({ type, tmdb, title, year }) {
    const browser = { 'User-Agent': BROWSER, 'Accept-Language': 'en-US' };
    const ids = tmdb
        ? await wikidataIds(type, tmdb)
        : { ok: true, rt: '', imdb: '', label: '', year: '' };
    let path = ids.rt;
    let via = path ? 'wikidata' : '';
    // A Wikidata outage must not be cached as "no score".
    let blocked = !ids.ok;
    const searchYear = ids.year || year;
    for (const name of path ? [] : searchTitles(ids.label, title)) {
        const found = await wikidataSearch(type, name, searchYear);
        if (!found.ok) blocked = true;
        if (found.rt) {
            path = found.rt;
            via = 'wikidata-search';
            break;
        }
        const search = await getText(
            `${RT}/search?search=${encodeURIComponent(name)}`,
            browser
        );
        if (search.status !== 200) blocked = true;
        path = pickSearchResult(search.text, type, name, searchYear);
        if (path) {
            via = 'search';
            break;
        }
    }
    if (path) {
        const page = await getText(`${RT}/${path}`, browser);
        if (page.status !== 200) blocked = true;
        const scores = parseTitlePage(page.text);
        if (scores.critics !== undefined || scores.audience !== undefined)
            return { found: true, ...scores, url: `${RT}/${path}`, via };
    }
    const critics = await omdbCritics(ids.imdb);
    if (critics !== undefined)
        return {
            found: true,
            critics,
            ...(path ? { url: `${RT}/${path}` } : {}),
            via: 'omdb',
        };
    return { found: false, ...(blocked ? { blocked: true } : {}) };
}

export function readParams(url) {
    const get = (key) => url.searchParams.get(key) ?? '';
    const type = get('type') === 'tv' ? 'tv' : 'movie';
    const tmdb = /^\d{1,9}$/.test(get('tmdb')) ? get('tmdb') : '';
    const title = get('title').replace(/\s+/g, ' ').trim().slice(0, 120);
    const year = /^(19|20)\d{2}$/.test(get('year')) ? get('year') : '';
    return { type, tmdb, title, year };
}

export async function GET(request) {
    const params = readParams(new URL(request.url));
    if (!params.tmdb && !params.title)
        return answer(400, { error: 'tmdb or title required' }, false);
    const result = await lookup(params);
    // One line per lookup, so Vercel's runtime logs show what the apps asked.
    console.log(
        JSON.stringify({
            type: params.type,
            tmdb: params.tmdb,
            title: params.title,
            year: params.year,
            found: result.found,
            via: result.via,
            blocked: result.blocked,
        })
    );
    // A blocked fetch is retried later instead of being cached as "no score";
    // a miss is kept a day, since new titles get their page later.
    return answer(200, result, !result.blocked, result.found ? 7 : 1);
}

export function OPTIONS() {
    return new Response(null, { status: 204, headers: HEADERS });
}
