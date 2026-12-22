import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    criticScoresTitle,
    criticScoresUrl,
    fetchCriticScores,
    parseCriticScores,
} from '@iptvnator/shared/interfaces';
// The Vercel function is plain JS outside any Nx project.
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
    parseTitlePage,
    pickSearchResult,
    pickWikidataSearch,
    readParams,
    readWikidata,
    searchTitles,
    // @ts-expect-error plain JS without type declarations
} from '../../../apps/phone-link/api/ratings.js';

const RT = 'https://www.rottentomatoes.com';

function memoryStorage(seed: Record<string, string> = {}) {
    const data = new Map(Object.entries(seed));
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
        get length() {
            return data.size;
        },
        key: (index: number) => Array.from(data.keys())[index] ?? null,
        data,
    };
}

test('service reads both scores from the scorecard JSON', () => {
    const html = `<html><script id="media-scorecard-json" data-json="reviewsData" type="application/json">${JSON.stringify(
        {
            audienceScore: { scorePercent: '91%' },
            criticsScore: { score: '87', certified: true },
        }
    )}</script></html>`;
    assert.deepEqual(parseTitlePage(html), {
        critics: 87,
        audience: 91,
        certified: true,
    });
});

test('service falls back to score-board attributes and JSON-LD', () => {
    assert.deepEqual(
        parseTitlePage(
            '<score-board-deprecated audiencescore="45" tomatometerscore="32">'
        ),
        { critics: 32, audience: 45, certified: false }
    );
    const ld = `<script type="application/ld+json">${JSON.stringify({
        aggregateRating: { name: 'Tomatometer', ratingValue: '74' },
    })}</script>`;
    assert.equal(parseTitlePage(ld).critics, 74);
    assert.deepEqual(parseTitlePage('<html>no scores</html>'), {});
});

test('service matches the search page by title and year', () => {
    const row = (path: string, name: string, year: number) =>
        `<search-page-media-row release-year="${year}" tomatometer-score="80"><a href="${RT}/${path}" class="unset" data-qa="info-name" slot="title">\n    ${name}\n</a></search-page-media-row>`;
    const html =
        `<search-page-result type="tvSeries">${row('tv/example_show', 'Example Film', 2019)}</search-page-result>` +
        `<search-page-result type="movie">${row('m/example_film_1990', 'Example Film', 1990)}${row('m/example_film', 'The Example Film', 2019)}</search-page-result>`;
    assert.equal(
        pickSearchResult(html, 'movie', 'Example Film', '2019'),
        'm/example_film'
    );
    assert.equal(
        pickSearchResult(html, 'tv', 'Example Film', '2020'),
        'tv/example_show'
    );
    assert.equal(pickSearchResult(html, 'movie', 'Other Film', '2019'), '');
    assert.equal(pickSearchResult(html, 'movie', 'Example Film', '2005'), '');
});

const rows = (bindings: Record<string, string>[]) =>
    JSON.stringify({
        results: {
            bindings: bindings.map((row) =>
                Object.fromEntries(
                    Object.entries(row).map(([key, value]) => [key, { value }])
                )
            ),
        },
    });

test('service reads the English title and year Wikidata knows', () => {
    assert.deepEqual(
        readWikidata(
            'movie',
            rows([
                {
                    rt: 'm/example_film',
                    label: 'Example Film',
                    date: '2026-04-30T00:00:00Z',
                },
                { rt: 'm/example_film', date: '2026-03-05T00:00:00Z' },
            ])
        ),
        {
            ok: true,
            rt: 'm/example_film',
            imdb: '',
            label: 'Example Film',
            year: '2026',
        }
    );
    // An outage is not "no page": the answer must not be cached.
    assert.equal(readWikidata('movie', '<html>busy</html>').ok, false);
});

test('service searches each half of a bilingual title', () => {
    assert.deepEqual(
        searchTitles('Example Letters', 'Örnek Zarflar - Beispiel Briefe'),
        ['Example Letters', 'Örnek Zarflar - Beispiel Briefe', 'Örnek Zarflar']
    );
    assert.deepEqual(searchTitles('', 'Example'), ['Example']);
});

test('service takes a Wikidata search hit only when the year picks one title', () => {
    const text = rows([
        { item: 'Q1', rt: 'm/example_letters', date: '2026-03-05T00:00:00Z' },
        { item: 'Q1', rt: 'm/example_letters', date: '2027-01-28T00:00:00Z' },
        {
            item: 'Q2',
            rt: 'm/example_letters_1990',
            date: '1990-01-01T00:00:00Z',
        },
        { item: 'Q3', rt: 'tv/example_letters', date: '2026-01-01T00:00:00Z' },
    ]);
    assert.deepEqual(pickWikidataSearch('movie', text, '2026'), {
        ok: true,
        rt: 'm/example_letters',
    });
    assert.equal(pickWikidataSearch('movie', text, '').rt, '');
    assert.equal(
        pickWikidataSearch('tv', text, '2026').rt,
        'tv/example_letters'
    );
    assert.equal(pickWikidataSearch('movie', 'busy', '2026').ok, false);
});

test('service accepts only clean parameters', () => {
    assert.deepEqual(
        readParams(
            new URL(
                'https://relay.example/api/ratings?type=tv&tmdb=12a&title=%20Ornek%20%20Dizi%20&year=99'
            )
        ),
        { type: 'tv', tmdb: '', title: 'Ornek Dizi', year: '' }
    );
});

test('client builds the request from a provider title', () => {
    assert.equal(
        criticScoresTitle('TR: Örnek Film (2019) 1080p'),
        'Örnek Film'
    );
    assert.equal(
        criticScoresUrl('https://relay.example/api/ratings', {
            kind: 'series',
            title: 'EN: Example Show',
            year: '2019-04-02',
            tmdbId: 42,
        }),
        'https://relay.example/api/ratings?type=tv&tmdb=42&title=Example%20Show&year=2019'
    );
    assert.equal(
        criticScoresTitle(
            'Example Hero: Part 2 [TR SUB] [4K Dolby Vision HDR]'
        ),
        'Example Hero: Part 2'
    );
    assert.equal(
        criticScoresUrl('https://relay.example', { kind: 'movie', title: ' ' }),
        null
    );
});

test('client keeps only valid scores and Rotten Tomatoes links', () => {
    assert.deepEqual(
        parseCriticScores({
            found: true,
            critics: 87,
            audience: 140,
            certified: true,
            url: 'https://evil.example/m/x',
        }),
        { critics: 87, certified: true }
    );
    assert.equal(parseCriticScores({ found: false }), null);
});

test('client caches answers, but not a blocked or failed lookup', async () => {
    const storage = memoryStorage({
        'mimet:ratings-endpoint': 'https://relay.example/api/ratings',
    });
    let calls = 0;
    let body: unknown = { found: false, blocked: true };
    const fetchFn = async () => {
        calls++;
        return { ok: true, json: async () => body };
    };
    const request = { kind: 'movie' as const, title: 'Example Film' };
    assert.equal(await fetchCriticScores(fetchFn, request, storage), null);
    body = { found: true, critics: 64, url: `${RT}/m/example_film` };
    assert.deepEqual(await fetchCriticScores(fetchFn, request, storage), {
        critics: 64,
        url: `${RT}/m/example_film`,
    });
    assert.deepEqual(await fetchCriticScores(fetchFn, request, storage), {
        critics: 64,
        url: `${RT}/m/example_film`,
    });
    assert.equal(calls, 2);
    const failing = async () => {
        throw new Error('offline');
    };
    assert.equal(
        await fetchCriticScores(
            failing,
            { kind: 'movie', title: 'Y' },
            storage
        ),
        null
    );
});

test('client forgets "no score" answers after a few hours and drops v0.35.0 ones', async () => {
    const endpoint = 'https://relay.example/api/ratings';
    const old = 'mimet:rt:type=movie&title=Example%20Film';
    const storage = memoryStorage({
        'mimet:ratings-endpoint': endpoint,
        [old]: JSON.stringify({ at: Date.now(), scores: null }),
    });
    let body: unknown = { found: true, critics: 71 };
    let calls = 0;
    const fetchFn = async () => {
        calls++;
        return { ok: true, json: async () => body };
    };
    const request = { kind: 'movie' as const, title: 'Example Film' };
    // The miss v0.35.0 saved is not read, and is cleared on the next save.
    assert.deepEqual(await fetchCriticScores(fetchFn, request, storage), {
        critics: 71,
    });
    assert.equal(storage.getItem(old), null);
    body = { found: false };
    const other = { kind: 'movie' as const, title: 'Other Film' };
    assert.equal(await fetchCriticScores(fetchFn, other, storage), null);
    assert.equal(await fetchCriticScores(fetchFn, other, storage), null);
    assert.equal(calls, 2);
    const key = Array.from(storage.data.keys()).find((k) =>
        k.includes('Other')
    ) as string;
    storage.setItem(
        key,
        JSON.stringify({ at: Date.now() - 4 * 3600 * 1000, scores: null })
    );
    body = { found: true, audience: 55 };
    assert.deepEqual(await fetchCriticScores(fetchFn, other, storage), {
        audience: 55,
    });
    assert.equal(calls, 3);
});
