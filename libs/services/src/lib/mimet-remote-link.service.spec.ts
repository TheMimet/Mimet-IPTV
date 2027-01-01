import { TestBed } from '@angular/core/testing';
import {
    REMOTE_HELLO_TIMEOUT_MS,
    openRemote,
    remoteLinkTopics,
    sealRemote,
    signInAccount,
    watchSyncAccount,
    type WatchSyncAccount,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { MimetRemoteLinkService } from './mimet-remote-link.service';
import { PlaylistsService } from './playlists.service';

class FakeEvents {
    static last: FakeEvents;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onerror?: () => void;
    readyState = 0;
    close = jest.fn();
    constructor(readonly url: string) {
        FakeEvents.last = this;
    }
}

const row = (_id: string, username: string) => ({
    _id,
    serverUrl: 'http://provider.example',
    username,
    password: 'pass',
});
const topicsOf = (username: string) =>
    remoteLinkTopics(
        watchSyncAccount(
            'http://provider.example',
            username,
            'pass'
        ) as WatchSyncAccount
    );

describe('MimetRemoteLinkService', () => {
    const original = window.fetch;
    let post: jest.Mock;
    let service: MimetRemoteLinkService;

    beforeEach(() => {
        jest.useFakeTimers();
        post = jest.fn().mockResolvedValue({ ok: true, status: 200 });
        Object.assign(window, { EventSource: FakeEvents, fetch: post });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([row('a', 'first'), row('b', 'second')]),
                    },
                },
            ],
        });
        service = TestBed.inject(MimetRemoteLinkService);
    });
    afterEach(() => {
        service.disconnect();
        jest.useRealTimers();
        window.fetch = original;
        delete (window as { EventSource?: unknown }).EventSource;
    });

    const sentTo = (username: string) =>
        post.mock.calls
            .filter(([url]) => url.endsWith(topicsOf(username).commands))
            .map(([, init]) => openRemote(topicsOf(username), init.body)?.p);
    const answerOn = (username: string) =>
        FakeEvents.last.onmessage?.({
            data: JSON.stringify({
                event: 'message',
                time: 1,
                message: sealRemote(topicsOf(username), { view: 'home' }),
            }),
        });

    it('reports the TV as away when the relay never opens', async () => {
        await service.connect();
        expect(service.status()).toBe('connecting');
        jest.advanceTimersByTime(REMOTE_HELLO_TIMEOUT_MS + 1);
        expect(service.status()).toBe('offline');
    });

    it('asks on every account and keeps to the one the TV answers on', async () => {
        await service.connect();
        FakeEvents.last.onopen?.();
        await jest.advanceTimersByTimeAsync(0);
        expect(sentTo('first')).toEqual([{ c: 'hello' }]);
        expect(sentTo('second')).toEqual([{ c: 'hello' }]);

        answerOn('second');
        expect(service.status()).toBe('online');
        expect(service.playlistId()).toBe('b');
        await service.send({ c: 'toggle' });
        expect(sentTo('first')).toHaveLength(1);
        expect(sentTo('second')).toHaveLength(2);

        await service.send(
            { c: 'open', item: { kind: 'movie', id: '5', title: 'F' } },
            false,
            'a'
        );
        expect(sentTo('first')).toHaveLength(2);
    });

    it('finds a TV that knows the provider by another address', async () => {
        const topics = remoteLinkTopics(
            signInAccount('second', 'pass') as WatchSyncAccount
        );
        await service.connect();
        FakeEvents.last.onmessage?.({
            data: JSON.stringify({
                event: 'message',
                message: sealRemote(topics, { view: 'home' }),
            }),
        });
        expect(service.status()).toBe('online');
        expect(service.playlistId()).toBe('b');
        await service.send({ c: 'toggle' });
        expect(post.mock.calls.pop()?.[0]).toContain(topics.commands);
    });

    it('keeps asking, and a late answer brings the remote up', async () => {
        await service.connect();
        FakeEvents.last.onopen?.();
        await jest.advanceTimersByTimeAsync(REMOTE_HELLO_TIMEOUT_MS + 1);
        expect(service.status()).toBe('offline');
        await jest.advanceTimersByTimeAsync(15_000);
        expect(sentTo('first')).toHaveLength(2);
        answerOn('first');
        expect(service.status()).toBe('online');
    });

    it('notices a TV that went away', async () => {
        await service.connect();
        FakeEvents.last.onopen?.();
        await jest.advanceTimersByTimeAsync(0);
        answerOn('first');
        await service.send({ c: 'toggle' });
        await jest.advanceTimersByTimeAsync(REMOTE_HELLO_TIMEOUT_MS + 1);
        expect(service.status()).toBe('offline');
    });

    it('tells an unreachable relay from a silent TV', async () => {
        post.mockRejectedValue(new Error('offline'));
        await service.connect();
        FakeEvents.last.onopen?.();
        await jest.advanceTimersByTimeAsync(REMOTE_HELLO_TIMEOUT_MS + 1);
        expect(service.status()).toBe('no-relay');
    });
});
