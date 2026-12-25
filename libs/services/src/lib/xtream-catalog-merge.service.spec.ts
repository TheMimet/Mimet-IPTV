import { TestBed } from '@angular/core/testing';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { ParentalLockLockStore, ParentalLockService } from './parental-lock';
import { SourceActivityService } from './source-activity.service';
import { XtreamCatalogCommitService } from './xtream-catalog-commit.service';
import { XtreamCatalogFetchService } from './xtream-catalog-fetch.service';
import { XtreamCatalogMergeService } from './xtream-catalog-merge.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

const source = {
    _id: 'a',
    serverUrl: 'http://panel',
    username: 'u',
    password: 'p',
} as PlaylistMeta;

describe('XtreamCatalogMergeService', () => {
    const save = jest.fn();
    const fetcher = { categories: jest.fn(), content: jest.fn() };
    const commit = { readCurrentOrNull: jest.fn() };
    const pending = { getOrThrow: jest.fn() };
    const originalElectron = window.electron;
    let service: XtreamCatalogMergeService;
    let announced: string[];

    beforeEach(() => {
        save.mockReset().mockResolvedValue({ success: true, added: 1 });
        fetcher.categories.mockReset().mockResolvedValue([{}]);
        fetcher.content.mockReset().mockResolvedValue([{}]);
        commit.readCurrentOrNull.mockReset().mockResolvedValue(source);
        pending.getOrThrow.mockReset().mockReturnValue(null);
        window.electron = {
            dbMergeXtreamCatalog: save,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                { provide: XtreamCatalogFetchService, useValue: fetcher },
                { provide: XtreamCatalogCommitService, useValue: commit },
                { provide: XtreamPendingRestoreService, useValue: pending },
                {
                    provide: ParentalLockService,
                    useValue: {
                        initialize: () => Promise.resolve(),
                        locksReadable: () => true,
                    },
                },
                {
                    provide: ParentalLockLockStore,
                    useValue: {
                        withXtreamCategoryLocks: (
                            _id: string,
                            _type: string,
                            run: (ids: number[]) => Promise<void>
                        ) => run([7]),
                    },
                },
            ],
        });
        service = TestBed.inject(XtreamCatalogMergeService);
        announced = [];
        TestBed.inject(SourceActivityService).catalogAdditions$.subscribe(
            (id) => announced.push(id)
        );
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('saves the new list with its locks and tells the open screens', async () => {
        await expect(service.merge(source, 'series')).resolves.toBe(true);
        expect(save).toHaveBeenCalledWith('a', 'series', [{}], [{}], [7]);
        expect(announced).toEqual(['a']);
    });

    it('never saves an empty answer', async () => {
        fetcher.content.mockResolvedValue([]);
        await expect(service.merge(source, 'series')).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
    });

    it('drops the answer when the source was edited or removed meanwhile', async () => {
        commit.readCurrentOrNull.mockResolvedValueOnce({
            ...source,
            username: 'other',
        });
        await expect(service.merge(source, 'movie')).resolves.toBe(false);
        commit.readCurrentOrNull.mockResolvedValueOnce(null);
        await expect(service.merge(source, 'movie')).resolves.toBe(false);
        expect(save).not.toHaveBeenCalled();
        expect(announced).toEqual([]);
    });

    it('waits for an import that has not finished', async () => {
        save.mockResolvedValue({ success: true, skipped: true, added: 0 });
        await expect(service.merge(source, 'movie')).resolves.toBe(false);
        expect(announced).toEqual([]);
    });
});
