import { TestBed } from '@angular/core/testing';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import { MimetMatchesService } from './mimet-matches.service';
import { MimetSourceCatalogService } from './mimet-source-catalog.service';

describe('Bugünkü maçlar', () => {
    const now = new Date(2026, 11, 23, 15, 0).getTime();
    const api = { getShortEpg: jest.fn() };
    const channel = (id: number, title: string, category_id: number) => ({
        xtream_id: id,
        title,
        category_id,
    });
    const program = (title: string, hour: number) => {
        const start = new Date(2026, 11, 23, hour, 0).getTime() / 1000;
        return {
            title,
            start_timestamp: String(start),
            stop_timestamp: String(start + 2 * 3600),
        };
    };
    let matches: MimetMatchesService;

    beforeEach(() => {
        localStorage.clear();
        jest.resetAllMocks();
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamApiService, useValue: api },
                {
                    provide: MimetSourceCatalogService,
                    useValue: {
                        credentials: async () => ({ serverUrl: 'http://tv' }),
                        categories: async () =>
                            new Map([
                                ['1', { name: 'SPOR' }],
                                ['2', { name: 'HABER' }],
                            ]),
                        items: async () => [
                            channel(1, 'Örnek Spor 1', 1),
                            channel(2, 'Örnek Spor 2', 1),
                            channel(3, 'Örnek Haber', 2),
                        ],
                    },
                },
            ],
        });
        matches = TestBed.inject(MimetMatchesService);
    });

    it('asks the sports channels only and keeps the answer', async () => {
        api.getShortEpg.mockImplementation(async (_: unknown, id: number) =>
            id === 1
                ? [
                      program('Futbol: Kuzeyspor - Güneyspor', 20),
                      program('Spor Bülteni', 18),
                  ]
                : []
        );
        const steps: number[] = [];
        const result = await matches.load(
            'p',
            new AbortController().signal,
            (progress) => steps.push(progress.done),
            now
        );
        expect(
            api.getShortEpg.mock.calls.map((call) => call[1]).sort()
        ).toEqual([1, 2]);
        expect(steps).toEqual([1, 2]);
        expect(result).toMatchObject({ total: 2, done: 2, empty: 1 });
        expect(result.matches).toHaveLength(1);
        expect(matches.keptResult('p', now + 60_000)).toBe(result);
        expect(matches.keptResult('other', now)).toBeNull();
    });

    it('fails when no channel answers', async () => {
        api.getShortEpg.mockRejectedValue(new Error('down'));
        await expect(
            matches.load(
                'p',
                new AbortController().signal,
                () => undefined,
                now
            )
        ).rejects.toThrow('No programme guide');
        expect(matches.keptResult('p', now)).toBeNull();
    });
});
