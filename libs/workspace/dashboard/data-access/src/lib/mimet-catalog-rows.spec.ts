import type {
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    buildMimetCatalogRows,
    buildMimetNewestRow,
    interleaveMimetRows,
} from './mimet-catalog-rows.service';
import { MIMET_ROW_ITEM_LIMIT } from './mimet-catalog-row.util';
import { toMimetBillboardDetails } from './mimet-billboard-details.service';

function category(
    id: number,
    name: string,
    extra: Partial<XtreamCategoryFromDb> = {}
): XtreamCategoryFromDb {
    return {
        id,
        name,
        playlist_id: 'source',
        type: 'movies',
        xtream_id: id,
        hidden: false,
        locked: false,
        ...extra,
    };
}

function item(
    id: number,
    categoryId: number,
    added: number
): XtreamContentItem {
    return {
        id,
        category_id: categoryId,
        title: `Synthetic ${id}`,
        rating: '7.5',
        added: String(added),
        poster_url: `https://example.test/${id}.jpg`,
        xtream_id: id,
        type: 'movie',
    };
}

const items = (categoryId: number, count: number, start = 0) =>
    Array.from({ length: count }, (_, index) =>
        item(categoryId * 1000 + index, categoryId, start + index)
    );

describe('buildMimetCatalogRows', () => {
    it('keeps category order, newest first, and skips hidden, locked and thin categories', () => {
        const rows = buildMimetCatalogRows(
            'movie',
            [
                category(2, 'Second'),
                category(1, 'First'),
                category(3, 'Hidden', { hidden: true }),
                category(4, 'Locked', { locked: true }),
                category(5, 'Thin'),
            ],
            [
                ...items(1, 5),
                ...items(2, 6),
                ...items(3, 9),
                ...items(4, 9),
                ...items(5, 2),
            ],
            8
        );

        expect(rows.map((row) => row.title)).toEqual(['Second', 'First']);
        expect(rows[0].items[0].addedAt).toBe(5);
        expect(rows[0].newest).toBe(false);
    });

    it('caps rows and items', () => {
        const categories = [1, 2, 3].map((id) => category(id, `C${id}`));
        const content = [1, 2, 3].flatMap((id) => items(id, 40));
        const rows = buildMimetCatalogRows('movie', categories, content, 2);
        expect(rows).toHaveLength(2);
        expect(rows[0].items).toHaveLength(MIMET_ROW_ITEM_LIMIT);
    });
});

describe('copies of a film', () => {
    const copies = [
        ...items(1, 30).map((row) => ({ ...row, title: 'Orbit Road (2026)' })),
        ...items(1, 5, 40),
    ];

    it('takes one place on a film row', () => {
        const [row] = buildMimetCatalogRows(
            'movie',
            [category(1, 'First')],
            copies.map((row, index) => ({
                ...row,
                title: index < 30 ? row.title : `Film ${index}`,
                poster_url: '',
            })),
            1
        );
        expect(row.items).toHaveLength(6);
        expect(new Set(row.items.map((item) => item.title)).size).toBe(6);
    });

    it('stays as listed on a series row', () => {
        const [row] = buildMimetCatalogRows(
            'series',
            [category(1, 'First', { type: 'series' })],
            copies,
            1
        );
        expect(row.items).toHaveLength(MIMET_ROW_ITEM_LIMIT);
    });
});

describe('buildMimetNewestRow', () => {
    it('takes the newest titles of visible categories only', () => {
        const row = buildMimetNewestRow(
            'movie',
            [category(1, 'Open'), category(2, 'Locked', { locked: true })],
            [...items(1, 5, 0), ...items(2, 5, 100)]
        );
        expect(row?.newest).toBe(true);
        expect(row?.items.every((entry) => entry.categoryId === 1)).toBe(true);
        expect(row?.items[0].addedAt).toBe(4);
    });

    it('returns null for an almost empty catalog', () => {
        expect(
            buildMimetNewestRow('series', [category(1, 'A')], items(1, 2))
        ).toBeNull();
    });
});

describe('interleaveMimetRows', () => {
    it('alternates movie and series rows', () => {
        const row = (key: string) => ({
            key,
            kind: 'movie' as const,
            title: key,
            newest: false,
            items: [],
        });
        expect(
            interleaveMimetRows(
                [row('m1'), row('m2'), row('m3')],
                [row('s1')]
            ).map((entry) => entry.key)
        ).toEqual(['m1', 's1', 'm2', 'm3']);
    });
});

describe('toMimetBillboardDetails', () => {
    it('reads backdrop, plot, year and genres from provider info', () => {
        expect(
            toMimetBillboardDetails({
                backdrop_path: ['https://example.test/wide.jpg'],
                plot: ' A synthetic plot ',
                genre: 'Drama, Mystery / Crime, Extra',
                releasedate: '2024-05-01',
            })
        ).toEqual({
            backdropUrl: 'https://example.test/wide.jpg',
            plot: 'A synthetic plot',
            year: 2024,
            genres: ['Drama', 'Mystery', 'Crime'],
        });
    });

    it('ignores empty or non-http values', () => {
        expect(
            toMimetBillboardDetails({ backdrop_path: ['file.jpg'], plot: '' })
        ).toEqual({ backdropUrl: null, plot: null, year: null, genres: [] });
        expect(toMimetBillboardDetails(null)).toBeNull();
    });
});
