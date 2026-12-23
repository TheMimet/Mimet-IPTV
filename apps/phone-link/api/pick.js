/**
 * Mimet "Ne izlesem?": the scored films of one genre on Rotten Tomatoes, so
 * the apps can suggest an unwatched one the viewer's own source has.
 *
 *   GET ?genre=comedy
 *       -> { films: [{ titles: ['The Holdovers', '...'], year: 2023,
 *                      critics: 97, minutes: 133 }] }
 *
 * One address per genre: score and length are chosen in the app, so the CDN
 * answers nearly every request. A browse page holds 28 to 50 titles, so the
 * list mixes several orders of the "at home" films. Turkish and original
 * names and the length come from Wikidata; a film without a known length
 * has no `minutes`. Answers are cached by the Vercel CDN for a day.
 */
import { parseBrowsePage, titleNames } from './popular.js';
import { AGENT, BROWSER, getText, HEADERS, RT } from './ratings.js';

export const GENRES = [
    'action',
    'adventure',
    'animation',
    'comedy',
    'crime',
    'documentary',
    'drama',
    'fantasy',
    'history',
    'horror',
    'kids_and_family',
    'mystery_and_thriller',
    'romance',
    'sci_fi',
    'war',
    'western',
];
const LIMIT = 400;
const NAMES_AT_ONCE = 100;
const SORTS = ['popular', 'critic_highest', 'audience_highest', 'newest'];
const GRADES = ['certified_fresh', 'fresh'];

/** The addresses to read: two pages of every order. */
export function browseAddresses(genre) {
    return GRADES.flatMap((grade) =>
        SORTS.map(
            (sort) =>
                `${RT}/browse/movies_at_home/critics:${grade}~genres:${genre}~sort:${sort}`
        )
    );
}

/** The larger page when there is one, then one further page if it answers. */
async function browse(url) {
    const headers = { 'User-Agent': BROWSER, 'Accept-Language': 'en-US' };
    const read = async (page) =>
        parseBrowsePage((await getText(url + page, headers, 7000)).text);
    const [second, fourth] = await Promise.all([
        read('?page=2'),
        read('?page=4'),
    ]);
    return (second.length ? second : await read('')).concat(fourth);
}

/** Scored films, each once, in turn from the lists. */
export function mergeFilms(lists) {
    const films = new Map();
    const longest = Math.max(0, ...lists.map((list) => list.length));
    for (let index = 0; index < longest; index++)
        for (const list of lists) {
            const film = list[index];
            if (
                film?.critics !== undefined &&
                film.path.startsWith('m/') &&
                !films.has(film.path)
            )
                films.set(film.path, film);
        }
    return [...films.values()].slice(0, LIMIT);
}

/** Rows of the Wikidata answer: path -> names and length in minutes. */
export function readFacts(text, facts = new Map()) {
    for (const row of JSON.parse(text).results.bindings) {
        const known = facts.get(row.rt.value) ?? { names: [] };
        for (const name of [row.tr?.value, row.original?.value])
            if (name && !known.names.includes(name)) known.names.push(name);
        const minutes = Math.round(Number(row.minutes?.value));
        // A cut-down or wrong length is worse than none.
        if (minutes >= 40 && minutes <= 400)
            known.minutes = Math.min(known.minutes ?? minutes, minutes);
        facts.set(row.rt.value, known);
    }
    return facts;
}

async function wikidataFacts(paths) {
    const facts = new Map();
    const chunks = [];
    for (let at = 0; at < paths.length; at += NAMES_AT_ONCE)
        chunks.push(paths.slice(at, at + NAMES_AT_ONCE));
    const read = await Promise.all(
        chunks.map(async (chunk) => {
            const values = chunk.map((path) => `"${path}"`).join(' ');
            // psn: the length in its normal unit (seconds), whatever was typed.
            const query = `SELECT ?rt ?tr ?original ?minutes WHERE { VALUES ?rt { ${values} } ?item wdt:P1258 ?rt . OPTIONAL { ?item rdfs:label ?tr FILTER(LANG(?tr) = "tr") } OPTIONAL { ?item wdt:P1476 ?original } OPTIONAL { ?item p:P2047/psn:P2047/wikibase:quantityAmount ?seconds . BIND(?seconds / 60 AS ?minutes) } }`;
            const { text } = await getText(
                `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`,
                {
                    'User-Agent': AGENT,
                    Accept: 'application/sparql-results+json',
                },
                9000
            );
            try {
                readFacts(text, facts);
                return true;
            } catch {
                return false;
            }
        })
    );
    return { facts, complete: read.every(Boolean) };
}

export async function pick(genre) {
    const lists = await Promise.all(browseAddresses(genre).map(browse));
    const films = mergeFilms(lists);
    const { facts, complete } = await wikidataFacts(
        films.map((film) => film.path)
    );
    return {
        films: films.map(({ path, title, year, critics }) => {
            const known = facts.get(path);
            return {
                titles: titleNames(title, known?.names),
                ...(year ? { year } : {}),
                critics,
                ...(known?.minutes ? { minutes: known.minutes } : {}),
            };
        }),
        complete: complete && lists.filter((list) => list.length).length >= 5,
    };
}

export async function GET(request) {
    const genre = new URL(request.url).searchParams.get('genre') ?? '';
    if (!GENRES.includes(genre))
        return new Response(JSON.stringify({ error: 'genre' }), {
            status: 400,
            headers: { ...HEADERS, 'Content-Type': 'application/json' },
        });
    const { films, complete } = await pick(genre);
    console.log(
        `pick: ${genre} ${films.length} films, ${films.filter((f) => f.minutes).length} with a length${complete ? '' : ' (incomplete)'}`
    );
    return new Response(JSON.stringify({ films }), {
        // A failure status keeps the CDN serving the last good answer.
        status: films.length ? 200 : 502,
        headers: {
            ...HEADERS,
            'Content-Type': 'application/json',
            'Cache-Control': !films.length
                ? 'no-store'
                : complete
                  ? 'public, max-age=21600, s-maxage=86400, stale-while-revalidate=604800, stale-if-error=604800'
                  : 'public, max-age=300, s-maxage=900',
        },
    });
}

export function OPTIONS() {
    return new Response(null, { status: 204, headers: HEADERS });
}
