import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { DownloadsService, PlaylistsService } from '@iptvnator/services';
import {
    XTREAM_DATA_SOURCE,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { MimetNightDownloads } from './mimet-night-downloads';

const NIGHT = new Date(2026, 0, 2, 3, 0);
const DAY = new Date(2026, 0, 2, 12, 0);

describe('MimetNightDownloads', () => {
    let episodes: string[];
    let used: string;
    let positions: Record<string, unknown>[];
    let list: { id: number; xtreamId: number; status: string }[];
    let service: MimetNightDownloads;
    const downloads = {
        downloads: () => list.map((d) => ({ ...d, playlistId: 'p' })),
        activeCount: () =>
            list.filter((d) => ['downloading', 'queued'].includes(d.status))
                .length,
        loadDownloads: jest.fn(async () => undefined),
        getDownloadByContent: (id: number) =>
            list.find((d) => d.xtreamId === id),
        startDownload: jest.fn(async ({ xtreamId }: { xtreamId: number }) => {
            list.push({
                id: 50 + list.length,
                xtreamId,
                status: 'downloading',
            });
            return { success: true };
        }),
        pauseDownload: jest.fn(async () => ({ success: true })),
        resumeDownload: jest.fn(async () => ({ success: true })),
    };
    const trash = jest.fn(async () => true);

    beforeEach(() => {
        jest.clearAllMocks();
        localStorage.clear();
        episodes = ['1', '2'];
        used = '0';
        list = [];
        positions = [
            {
                contentXtreamId: 1,
                seriesXtreamId: 7,
                contentType: 'episode',
                positionSeconds: 10,
                durationSeconds: 1000,
                updatedAt: new Date(2026, 0, 1).toISOString(),
            },
        ];
        (window as unknown as { electron: unknown }).electron = {
            mimetTrashDownload: trash,
        };
        TestBed.configureTestingModule({
            providers: [
                { provide: DownloadsService, useValue: downloads },
                { provide: TranslateService, useValue: { currentLang: 'tr' } },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([
                                {
                                    _id: 'p',
                                    serverUrl: 'http://x.example',
                                    username: 'u',
                                    password: 'p',
                                },
                            ]),
                    },
                },
                {
                    provide: XtreamApiService,
                    useValue: {
                        getAccountInfo: async () => ({
                            user_info: { active_cons: used },
                        }),
                        getSeriesInfo: async () => ({
                            info: { name: 'Dizi' },
                            episodes: {
                                1: episodes.map((id) => ({
                                    id,
                                    episode_num: id,
                                })),
                            },
                        }),
                    },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getAllPlaybackPositions: async () => positions,
                        getFavorites: async () => [],
                    },
                },
            ],
        });
        service = TestBed.runInInjectionContext(
            () => new MimetNightDownloads()
        );
        localStorage.setItem(
            'mimet:night-downloads',
            '{"on":true,"remove":true}'
        );
    });

    const later = (date: Date, days: number) =>
        new Date(date.getTime() + days * 24 * 3600_000);

    it('remembers a series first and downloads only what is new later', async () => {
        await service.tick(NIGHT);
        expect(downloads.startDownload).not.toHaveBeenCalled();
        episodes.push('3');
        await service.tick(later(DAY, 1));
        expect(downloads.startDownload).not.toHaveBeenCalled();
        await service.tick(later(NIGHT, 1));
        expect(downloads.startDownload).toHaveBeenCalledWith(
            expect.objectContaining({ xtreamId: 3, seriesXtreamId: 7 })
        );
    });

    it('waits while someone watches and pauses when they start', async () => {
        await service.tick(NIGHT);
        episodes.push('3');
        used = '1';
        await service.tick(later(NIGHT, 1));
        expect(downloads.startDownload).not.toHaveBeenCalled();
        used = '0';
        await service.tick(later(NIGHT, 1));
        expect(downloads.startDownload).toHaveBeenCalledTimes(1);
        used = '1';
        await service.tick(later(NIGHT, 1));
        expect(downloads.pauseDownload).not.toHaveBeenCalled();
        used = '2';
        await service.tick(later(NIGHT, 1));
        expect(downloads.pauseDownload).toHaveBeenCalledWith(50);
        list[0].status = 'paused';
        used = '0';
        await service.tick(later(NIGHT, 1));
        expect(downloads.resumeDownload).toHaveBeenCalledWith(50);
    });

    it('removes only its own episodes, once watched', async () => {
        await service.tick(NIGHT);
        episodes.push('3');
        await service.tick(later(NIGHT, 1));
        list[0].status = 'completed';
        list.push({ id: 9, xtreamId: 1, status: 'completed' });
        for (const id of [1, 3])
            positions.push({
                contentXtreamId: id,
                contentType: 'episode',
                positionSeconds: 990,
                durationSeconds: 1000,
                updatedAt: later(NIGHT, 1).toISOString(),
            });
        await service.tick(later(NIGHT, 1));
        expect(trash).not.toHaveBeenCalled();
        await service.tick(later(DAY, 1));
        expect(trash.mock.calls).toEqual([[50]]);
    });

    it('does nothing while off', async () => {
        localStorage.clear();
        await service.tick(NIGHT);
        expect(downloads.loadDownloads).not.toHaveBeenCalled();
    });
});
