import type {
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import { buildMimetPopularRow } from './mimet-popular-rows.service';

const category = (id: number, extra: Partial<XtreamCategoryFromDb> = {}) =>
    ({
        id,
        name: `C${id}`,
        hidden: false,
        locked: false,
        ...extra,
    }) as XtreamCategoryFromDb;
const item = (id: number, title: string, categoryId = 1, year?: number) =>
    ({
        xtream_id: id,
        category_id: categoryId,
        title,
        release_year: year,
        poster_url: `https://example.test/${id}.jpg`,
        added: '0',
        rating: '',
    }) as XtreamContentItem;
const popular = ['A', 'B', 'C'].map((name) => ({
    titles: [`Fixture ${name}`],
    year: 2024,
}));

describe('buildMimetPopularRow', () => {
    it('orders the source titles by popularity', async () => {
        const row = await buildMimetPopularRow(
            'movie',
            popular,
            [category(1)],
            [
                item(3, 'Fixture C'),
                item(9, 'Something else'),
                item(2, 'Fixture B (2024)'),
                item(1, 'Fixture A', 1, 2024),
            ]
        );
        expect(row?.key).toBe('popular:movie');
        expect(row?.items.map((entry) => entry.xtreamId)).toEqual([1, 2, 3]);
    });

    it('leaves out hidden and locked categories, and thin rows', async () => {
        const row = await buildMimetPopularRow(
            'movie',
            popular,
            [
                category(1),
                category(2, { hidden: true }),
                category(3, { locked: true }),
            ],
            [
                item(1, 'Fixture A'),
                item(2, 'Fixture B', 2),
                item(3, 'Fixture C', 3),
            ]
        );
        expect(row).toBeNull();
    });
});
