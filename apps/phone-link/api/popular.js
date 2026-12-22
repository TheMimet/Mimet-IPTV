/**
 * Mimet popular titles: what is popular on Rotten Tomatoes right now, for the
 * film and series rows on the TV and PC home screens.
 *
 *   GET -> { movies: [{ titles: ['Dune: Part Two', '...'], year: 2024,
 *                       critics: 92 }],
 *            series: [...] }
 *
 * `titles` starts with the Rotten Tomatoes name; the Turkish and original
 * names from Wikidata follow, because IPTV sources often list those. Films
 * mix the "at home" and "in theaters" lists. The clients keep only titles
 * their own source has. Answers are cached by the Vercel CDN for six hours,
 * and an old answer is served while a new one is fetched.
 */
import {
    AGENT,
    BROWSER,
    decode,
    getText,
    HEADERS,
    normalTitle,
    percent,
    RT,
} from './ratings.js';

const LIST_LIMIT = 60;
const PAGES = {
    home: `${RT}/browse/movies_at_home/sort:popular`,
    theaters: `${RT}/browse/movies_in_theaters/sort:popular`,
    series: `${RT}/browse/tv_series_browse/sort:popular`,
};

/** The titles of a browse page, from its schema.org ItemList. */
export function parseBrowsePage(html) {
    for (const block of html.matchAll(
        /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g
    )) {
        let list;
        try {
            list = JSON.parse(block[1])?.itemListElement?.itemListElement;
        } catch {
            continue;
        }
        if (!Array.isArray(list)) continue;
        return list.flatMap((entry) => {
            const path = String(entry?.url ?? '').match(
                /^https:\/\/www\.rottentomatoes\.com\/((?:m|tv)\/[\w-]+)$/
            )?.[1];
            const title = decode(String(entry?.name ?? '')).trim();
            if (!path || !title) return [];
            const year = Number(
                String(entry.dateCreated ?? '').match(/^(?:19|20)\d{2}/)?.[0]
            );
            const critics = percent(entry.aggregateRating?.ratingValue);
            return [
                {
                    path,
                    title,
                    ...(year ? { year } : {}),
                    ...(critics !== undefined ? { critics } : {}),
                },
            ];
        });
    }
    return [];
}

/** Up to 50 titles; a short list has no second page and answers 404. */
async function browse(url) {
    const headers = { 'User-Agent': BROWSER, 'Accept-Language': 'en-US' };
    for (const page of ['?page=2', '']) {
        const list = parseBrowsePage((await getText(url + page, headers)).text);
        if (list.length) return list;
    }
    return [];
}

/** Takes from the lists in turn, each title once. */
export function mergeLists(...lists) {
    const merged = new Map();
    const longest = Math.max(...lists.map((list) => list.length));
    for (let index = 0; index < longest; index++)
        for (const list of lists) {
            const entry = list[index];
            if (entry && !merged.has(entry.path)) merged.set(entry.path, entry);
        }
    return [...merged.values()].slice(0, LIST_LIMIT);
}

/** Wikidata: Rotten Tomatoes path -> Turkish and original names. */
async function wikidataNames(paths) {
    const names = new Map();
    if (!paths.length) return names;
    const values = paths.map((path) => `"${path}"`).join(' ');
    const query = `SELECT ?rt ?tr ?original WHERE { VALUES ?rt { ${values} } ?item wdt:P1258 ?rt . OPTIONAL { ?item rdfs:label ?tr FILTER(LANG(?tr) = "tr") } OPTIONAL { ?item wdt:P1476 ?original } }`;
    const { text } = await getText(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`,
        { 'User-Agent': AGENT, Accept: 'application/sparql-results+json' },
        8000
    );
    try {
        for (const row of JSON.parse(text).results.bindings) {
            const known = names.get(row.rt.value) ?? [];
            for (const name of [row.tr?.value, row.original?.value])
                if (name) known.push(name);
            names.set(row.rt.value, known);
        }
    } catch {
        return null;
    }
    return names;
}

/**
 * Every name to look for. A name that only shortens the title is left out:
 * "Spider-Man" for "Spider-Man: Brand New Day" would find another film.
 */
export function titleNames(title, others = []) {
    const main = normalTitle(title);
    const seen = new Set([main]);
    const names = [title];
    for (const other of others) {
        // Wikidata labels may end in a note, such as "From (dizi)".
        const name = other.replace(/\s*\([^)]*\)\s*$/, '').trim();
        const key = normalTitle(name);
        if (!key || seen.has(key) || main.startsWith(`${key} `)) continue;
        seen.add(key);
        names.push(name);
    }
    return names;
}

export async function popular() {
    const [home, theaters, series] = await Promise.all([
        browse(PAGES.home),
        browse(PAGES.theaters),
        browse(PAGES.series),
    ]);
    const movies = mergeLists(home, theaters);
    const shows = mergeLists(series);
    const names = await wikidataNames(
        [...movies, ...shows].map((entry) => entry.path)
    );
    const toAnswer = ({ path, title, ...rest }) => ({
        titles: titleNames(title, names?.get(path)),
        ...rest,
    });
    return {
        body: { movies: movies.map(toAnswer), series: shows.map(toAnswer) },
        // A list or the names missing: ask again soon.
        complete:
            !!home.length && !!theaters.length && !!series.length && !!names,
    };
}

export async function GET() {
    const { body, complete } = await popular();
    const found = body.movies.length + body.series.length;
    console.log(
        `popular: ${body.movies.length} films, ${body.series.length} series${complete ? '' : ' (incomplete)'}`
    );
    return new Response(JSON.stringify(body), {
        // A failure status keeps the CDN serving the last good answer.
        status: found ? 200 : 502,
        headers: {
            ...HEADERS,
            'Content-Type': 'application/json',
            'Cache-Control': !found
                ? 'no-store'
                : complete
                  ? 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=604800, stale-if-error=604800'
                  : 'public, max-age=300, s-maxage=600',
        },
    });
}

export function OPTIONS() {
    return new Response(null, { status: 204, headers: HEADERS });
}
