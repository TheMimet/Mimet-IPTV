import { dueSeriesIds } from './mimet-new-episodes.service';

describe('dueSeriesIds', () => {
    const hour = 60 * 60_000;

    it('skips series checked in the last 6 hours, oldest first', () => {
        const now = 100 * hour;
        const counts = {
            a: { n: 3, seen: 3, checked: now - hour },
            b: { n: 3, seen: 3, checked: now - 7 * hour },
            c: { n: 3, seen: 3, checked: now - 20 * hour },
        };
        expect(dueSeriesIds(['a', 'b', 'c', 'd', 'b'], counts, now)).toEqual([
            'd',
            'c',
            'b',
        ]);
    });
});
