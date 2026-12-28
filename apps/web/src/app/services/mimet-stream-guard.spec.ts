import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { XtreamApiService } from '@iptvnator/portal/xtream/data-access';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { MimetStreamGuardService, streamBelongsTo } from './mimet-stream-guard';

const source = {
    _id: 's1',
    title: 'Örnek',
    serverUrl: 'http://panel.example.test:8080',
    username: 'demo user',
    password: 'demo-pass',
} as PlaylistMeta;
const film = 'http://panel.example.test:8080/movie/demo%20user/demo-pass/1.mkv';
const live = 'http://panel.example.test:8080/live/demo%20user/demo-pass/2.ts';

describe('MimetStreamGuardService', () => {
    let service: MimetStreamGuardService;
    let connections = { active_cons: '0', max_connections: '1' };

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('mimet:watch-sync-endpoint', 'http://sync.test');
        localStorage.setItem('mimet:remote-relay', 'http://relay.test');
        connections = { active_cons: '0', max_connections: '1' };
        Object.assign(window, {
            EventSource: class {
                close = jest.fn();
            },
            fetch: jest.fn(
                async (_url: string, init?: { method?: string }) => ({
                    ok: true,
                    text: async () =>
                        init?.method === 'POST'
                            ? JSON.stringify({ id: 'm1' })
                            : '',
                })
            ),
        });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal([source]) },
                },
                {
                    provide: XtreamApiService,
                    useValue: {
                        getAccountInfo: async () => ({
                            user_info: connections,
                        }),
                    },
                },
            ],
        });
        service = TestBed.inject(MimetStreamGuardService);
    });

    it('knows its source by the sign-in in the address', () => {
        expect(streamBelongsTo(film, source)).toBe(true);
        expect(
            streamBelongsTo(
                'http://cdn.example.test/streaming/timeshift.php?username=demo%20user&password=demo-pass&stream=2',
                source
            )
        ).toBe(true);
        expect(streamBelongsTo('http://other.test/a/b/1.ts', source)).toBe(
            false
        );
    });

    it('leaves files and other sources alone', () => {
        expect(service.open('file:///film.mkv')).toBe(true);
        expect(service.open('http://other.test/a/b/1.ts')).toBe(true);
        expect(service.open(film)).toBe(false);
    });

    it('asks once and then lets the next stream open', async () => {
        await expect(service.check(film)).resolves.toEqual({ state: 'free' });
        const release = service.hold(
            film,
            { kind: 'movie', title: 'Film' },
            jest.fn()
        );
        expect(service.open(live)).toBe(true);
        expect(service.playing(live)).toBe(true);
        release();
        expect(service.playing(live)).toBe(false);
    });

    it('reports an account in use elsewhere', async () => {
        connections.active_cons = '1';
        expect((await service.check(film)).state).toBe('silent');
        await expect(service.idle(film)).resolves.toBe(false);
    });

    it('ends a download before a film and asks about a recording', async () => {
        await service.check(film);
        const paused = jest.fn();
        service.hold(film, { kind: 'download', title: 'Bölüm' }, paused);
        expect(service.open(film)).toBe(false);
        const download = await service.check(film);
        expect(download).toMatchObject({ by: { id: '', kind: 'download' } });
        if (download.state === 'busy') await service.take(film, download.by);
        expect(paused).toHaveBeenCalledTimes(1);

        service.hold(live, { kind: 'record', title: 'Maç' }, jest.fn());
        expect(await service.check(film)).toMatchObject({
            state: 'busy',
            by: { kind: 'record', title: 'Maç' },
        });
        await expect(service.downloadMustWait(film)).resolves.toBe(true);
    });

    it('closes the earlier player when another one opens here', async () => {
        await service.check(film);
        const closed = jest.fn();
        service.hold(live, { kind: 'live', title: 'Kanal' }, closed);
        service.hold(film, { kind: 'movie', title: 'Film' }, jest.fn());
        expect(closed).toHaveBeenCalledTimes(1);
        expect(service.local(film)).toHaveLength(1);
    });
});
