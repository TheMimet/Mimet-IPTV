import { TestBed } from '@angular/core/testing';
import { REMOTE_HELLO_TIMEOUT_MS } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { MimetRemoteLinkService } from './mimet-remote-link.service';
import { PlaylistsService } from './playlists.service';

class RefusedEvents {
    onopen?: () => void;
    onmessage?: () => void;
    close = jest.fn();
}

describe('MimetRemoteLinkService', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        Object.assign(window, { EventSource: RefusedEvents });
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: PlaylistsService,
                    useValue: {
                        getAllPlaylists: () =>
                            of([
                                {
                                    serverUrl: 'http://provider.example',
                                    username: 'user',
                                    password: 'pass',
                                },
                            ]),
                    },
                },
            ],
        });
    });
    afterEach(() => {
        jest.useRealTimers();
        delete (window as { EventSource?: unknown }).EventSource;
    });

    it('reports the TV as away when the relay never opens', async () => {
        const service = TestBed.inject(MimetRemoteLinkService);
        await service.connect();
        expect(service.status()).toBe('connecting');
        jest.advanceTimersByTime(REMOTE_HELLO_TIMEOUT_MS + 1);
        expect(service.status()).toBe('offline');
        service.disconnect();
    });
});
