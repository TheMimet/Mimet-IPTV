import type {
    XtreamCategoryFromDb,
    XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    PHONE_ROWS_PER_KIND,
    phonePoster,
    readMimetPhoneRows,
} from './mimet-phone-rows';

const category = (id: number, extra = {}) =>
    ({
        id,
        name: `Category ${id}`,
        hidden: false,
        locked: false,
        ...extra,
    }) as XtreamCategoryFromDb;

const content = (id: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
        xtream_id: id * 100 + index,
        category_id: id,
        title: `Synthetic ${index}`,
        added: String(index),
        poster_url: 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/a.jpg',
    })) as XtreamContentItem[];

function memory(): Storage {
    const values = new Map<string, string>();
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
    } as Storage;
}

describe('readMimetPhoneRows', () => {
    it('asks for a few visible categories only and shows them as they arrive', async () => {
        const load = jest.fn(async (_kind: string, id: number) =>
            content(id, id === 2 ? 1 : 6)
        );
        const show = jest.fn();
        const rows = await readMimetPhoneRows({
            playlistId: 'p',
            movies: [
                category(1, { hidden: true }),
                ...[2, 3, 4, 5, 6, 7, 8, 9].map((id) => category(id)),
            ],
            series: [category(20)],
            load,
            show,
            storage: memory(),
        });
        expect(rows.map((row) => row.key)).toEqual([
            'movie:3',
            'series:20',
            'movie:4',
            'movie:5',
            'movie:6',
        ]);
        expect(rows.filter((row) => row.kind === 'movie')).toHaveLength(
            PHONE_ROWS_PER_KIND
        );
        expect(load).toHaveBeenCalledTimes(6);
        expect(show).toHaveBeenCalledTimes(5);
        expect(rows[0].items[0].xtreamId).toBe(305);
        expect(rows[0].items[0].posterUrl).toBe(
            'https://image.tmdb.org/t/p/w342/a.jpg'
        );
    });

    it('keeps rows for some hours and falls back to them when the source is down', async () => {
        const storage = memory();
        const base = {
            playlistId: 'p',
            movies: [category(3)],
            series: [],
            show: () => undefined,
            storage,
        };
        const load = jest.fn(async (_kind: string, id: number) =>
            content(id, 5)
        );
        await readMimetPhoneRows({ ...base, load, now: 1 });
        await readMimetPhoneRows({ ...base, load, now: 3_600_000 });
        expect(load).toHaveBeenCalledTimes(1);
        const down = jest.fn().mockRejectedValue(new Error('down'));
        const rows = await readMimetPhoneRows({
            ...base,
            load: down,
            now: 90_000_000,
        });
        expect(down).toHaveBeenCalledTimes(1);
        expect(rows).toHaveLength(1);
    });

    it('fails when nothing could be read, so the next visit tries again', async () => {
        await expect(
            readMimetPhoneRows({
                playlistId: 'p',
                movies: [category(3)],
                series: [category(4)],
                load: jest.fn().mockRejectedValue(new Error('down')),
                show: () => undefined,
                storage: null,
            })
        ).rejects.toThrow();
    });
});

describe('phonePoster', () => {
    it('leaves other hosts alone', () => {
        expect(phonePoster('https://example.test/w600/a.jpg')).toBe(
            'https://example.test/w600/a.jpg'
        );
        expect(phonePoster(null)).toBeNull();
    });
});
