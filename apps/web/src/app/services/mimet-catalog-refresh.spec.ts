import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import { XtreamCatalogMergeService } from '@iptvnator/services/xtream-catalog-merge';
import { MimetCatalogRefresh } from './mimet-catalog-refresh';

const HOUR = 3600_000;
const source = {
    _id: 'a',
    serverUrl: 'http://panel',
    username: 'u',
    password: 'p',
};

describe('MimetCatalogRefresh', () => {
    const merge = jest.fn();
    const create = (sources: unknown[] = [source]) => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: { getAllPlaylists: () => of(sources) },
                },
                { provide: XtreamCatalogMergeService, useValue: { merge } },
            ],
        });
        return TestBed.runInInjectionContext(() => new MimetCatalogRefresh());
    };
    const types = () => merge.mock.calls.map((call) => call[1]);

    beforeEach(() => {
        merge.mockReset().mockResolvedValue(true);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    it('looks at every start, then again after six hours', async () => {
        const refresh = create();
        await refresh.tick(0);
        expect(types()).toEqual(['series', 'movie']);
        await refresh.tick(5 * HOUR);
        expect(merge).toHaveBeenCalledTimes(2);
        await refresh.tick(6 * HOUR);
        expect(merge).toHaveBeenCalledTimes(4);
    });

    it('tries only the failed list again at the next tick', async () => {
        merge.mockRejectedValueOnce(new Error('timeout'));
        const refresh = create();
        await refresh.tick(0);
        await refresh.tick(HOUR / 4);
        expect(types()).toEqual(['series', 'movie', 'series']);
    });

    it('leaves other source kinds and unwanted lists alone', async () => {
        const refresh = create([
            { _id: 'm3u', url: 'http://list' },
            { ...source, xtreamContentTypes: ['live', 'series'] },
        ]);
        await refresh.tick(0);
        expect(types()).toEqual(['series']);
    });
});
