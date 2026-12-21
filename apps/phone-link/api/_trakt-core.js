/**
 * Mimet Trakt bridge: the rules of /api/trakt, kept apart from storage and
 * the network so they can be tested without Vercel or Trakt. The client is
 * libs/shared/interfaces/src/lib/trakt-watched.ts.
 *
 * Trakt lets a free account connect one outside app, so the service holds
 * the one connection for every device of an Xtream account and hands the
 * devices a compact list of what was watched there.
 */
export const TRAKT_API = 'https://api.trakt.tv';
/** Refresh the access token when it has less than this left. */
export const REFRESH_EARLY_MS = 24 * 3600 * 1000;
/** Turkish titles fetched per request; the rest come on the next read. */
export const TRANSLATIONS_PER_READ = 120;
/** Never hand out more than this many titles of each kind. */
export const LIST_LIMIT = 5000;

export function emptyTraktDoc() {
    return { v: 1, token: null, user: '', activity: '', list: null, tr: {} };
}

export function readTraktDoc(value) {
    const doc = emptyTraktDoc();
    if (!value || typeof value !== 'object') return doc;
    if (value.token && typeof value.token.access === 'string')
        doc.token = value.token;
    doc.user = typeof value.user === 'string' ? value.user : '';
    doc.activity = typeof value.activity === 'string' ? value.activity : '';
    doc.list = value.list && typeof value.list === 'object' ? value.list : null;
    doc.tr = value.tr && typeof value.tr === 'object' ? value.tr : {};
    return doc;
}

/** Trakt's token answer as the service keeps it. */
export function tokenFrom(answer, now) {
    if (!answer || typeof answer.access_token !== 'string') return null;
    const created = Number(answer.created_at) * 1000 || now;
    const lifetime = Number(answer.expires_in) * 1000 || 24 * 3600 * 1000;
    return {
        access: answer.access_token,
        refresh: String(answer.refresh_token || ''),
        expires: created + lifetime,
    };
}

export function needsRefresh(token, now) {
    return !!token && token.expires - now < REFRESH_EARLY_MS;
}

/**
 * What a device-token poll answer means. Trakt answers 400 while the code
 * waits, 429 when polled too fast, 404/409/410 for an unknown, used or
 * expired code and 418 when the user refused.
 */
export function pollState(status) {
    if (status === 200) return 'connected';
    if (status === 400 || status === 429) return 'pending';
    if (status === 418) return 'denied';
    return 'expired';
}

/** One stamp for "anything watched changed" from /sync/last_activities. */
export function activityStamp(activities) {
    if (!activities || typeof activities !== 'object') return '';
    const movies = activities.movies || {};
    const episodes = activities.episodes || {};
    const shows = activities.shows || {};
    return [
        movies.watched_at,
        episodes.watched_at,
        shows.hidden_at,
        movies.hidden_at,
    ]
        .map((value) => (typeof value === 'string' ? value : ''))
        .join('|');
}

function time(value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : 0;
}

function ids(media) {
    const out = {};
    const known = (media && media.ids) || {};
    if (Number.isFinite(Number(known.tmdb)) && Number(known.tmdb) > 0)
        out.tm = Number(known.tmdb);
    if (typeof known.imdb === 'string' && /^tt\d+$/.test(known.imdb))
        out.im = known.imdb;
    return out;
}

function titles(media, translated) {
    const out = [];
    for (const value of [media && media.title, translated])
        if (typeof value === 'string' && value.trim() && !out.includes(value))
            out.push(value);
    return out;
}

/** Trakt ids whose Turkish title is not known yet, movies first. */
export function missingTranslations(movies, shows, tr) {
    const out = [];
    for (const row of movies || []) {
        const id = row && row.movie && row.movie.ids && row.movie.ids.trakt;
        if (id && !(`m${id}` in tr)) out.push({ kind: 'movies', id });
    }
    for (const row of shows || []) {
        const id = row && row.show && row.show.ids && row.show.ids.trakt;
        if (id && !(`s${id}` in tr)) out.push({ kind: 'shows', id });
    }
    return out;
}

/** The Turkish title from a /translations/tr answer, '' when none. */
export function turkishTitle(answer) {
    if (!Array.isArray(answer)) return '';
    const row =
        answer.find((item) => item && item.country === 'tr' && item.title) ||
        answer.find((item) => item && item.title);
    return row && typeof row.title === 'string' ? row.title : '';
}

/**
 * The compact list devices read: titles (Trakt's and Turkish), year, TMDB
 * and IMDb ids, when it was last watched and, for a show, the watched
 * episode numbers per season.
 */
export function compactList(movies, shows, tr) {
    const out = { movies: [], shows: [] };
    for (const row of (movies || []).slice(0, LIST_LIMIT)) {
        const movie = row && row.movie;
        if (!movie) continue;
        out.movies.push({
            t: titles(movie, tr[`m${movie.ids && movie.ids.trakt}`]),
            y: Number(movie.year) || 0,
            ...ids(movie),
            at: time(row.last_watched_at),
        });
    }
    for (const row of (shows || []).slice(0, LIST_LIMIT)) {
        const show = row && row.show;
        if (!show) continue;
        const reset = time(row.reset_at);
        const e = {};
        for (const season of row.seasons || []) {
            const numbers = [];
            for (const episode of season.episodes || []) {
                // A rewatch started after this play: no longer watched.
                if (reset && time(episode.last_watched_at) <= reset) continue;
                if (Number.isFinite(Number(episode.number)))
                    numbers.push(Number(episode.number));
            }
            if (numbers.length) e[String(season.number)] = numbers;
        }
        out.shows.push({
            t: titles(show, tr[`s${show.ids && show.ids.trakt}`]),
            y: Number(show.year) || 0,
            ...ids(show),
            at: time(row.last_watched_at),
            e,
        });
    }
    return out;
}

/** What goes back to a device: ages instead of times (clocks disagree). */
export function traktReply(doc, now, extra = {}) {
    if (!doc.token) return { connected: false, ...extra };
    const list = doc.list || { movies: [], shows: [] };
    const age = (item) => {
        const { at, ...rest } = item;
        return { ...rest, age: at ? Math.max(0, now - at) : 0 };
    };
    return {
        connected: true,
        user: doc.user,
        movies: (list.movies || []).map(age),
        shows: (list.shows || []).map(age),
        ...extra,
    };
}
