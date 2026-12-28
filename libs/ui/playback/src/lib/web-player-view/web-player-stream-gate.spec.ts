import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    MIMET_STREAM_GUARD,
    type MimetGuardYield,
    type MimetStreamGuard,
} from '@iptvnator/services';
import type {
    ResolvedPortalPlayback,
    StreamGuardAnswer,
    StreamGuardHolder,
} from '@iptvnator/shared/interfaces';
import { WebPlayerStreamGate } from './web-player-stream-gate';

const tv: StreamGuardHolder = {
    id: 'tv01',
    device: 'tv',
    kind: 'live',
    title: 'Örnek Kanal',
};
const settle = async () => {
    TestBed.tick();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    TestBed.tick();
};

describe('WebPlayerStreamGate', () => {
    const playback = signal<ResolvedPortalPlayback>({
        streamUrl: 'http://panel.test/1',
        title: 'Film',
        startTime: 5,
    });
    const startTime = signal(5);
    const release = jest.fn();
    const close = jest.fn();
    let yielded: MimetGuardYield | undefined;
    let answer: StreamGuardAnswer;
    let holding = false;
    const guard = {
        open: () => holding,
        check: jest.fn(async () => answer),
        take: jest.fn(async () => true),
        hold: jest.fn((_url, _use, onYield) => {
            yielded = onYield;
            return release;
        }),
    };

    const create = (provided = true) => {
        TestBed.configureTestingModule({
            providers: provided
                ? [
                      {
                          provide: MIMET_STREAM_GUARD,
                          useValue: guard as unknown as MimetStreamGuard,
                      },
                  ]
                : [],
        });
        return TestBed.runInInjectionContext(
            () =>
                new WebPlayerStreamGate({
                    resolvedPlayback: playback,
                    resolvedIsLive: signal(false),
                    effectiveStartTime: startTime,
                    androidPlayback: {
                        suspended: () => false,
                        closeNative: close,
                    },
                    recoveryActions: { returnToWeb: jest.fn() },
                    liveAutoFormat: { pending: () => false },
                })
        );
    };

    beforeEach(() => {
        jest.clearAllMocks();
        holding = false;
        answer = { state: 'free' };
        startTime.set(5);
        playback.set({
            streamUrl: 'http://panel.test/1',
            title: 'Film',
            startTime: 5,
        });
    });

    it('never blocks without a guard', () => {
        expect(create(false).blocked()).toBe(false);
    });

    it('waits for the answer, then plays and announces', async () => {
        const gate = create();
        expect(gate.blocked()).toBe(true);
        await settle();
        expect(gate.blocked()).toBe(false);
        expect(guard.hold).toHaveBeenCalledWith(
            'http://panel.test/1',
            { kind: 'movie', title: 'Film' },
            expect.any(Function)
        );
    });

    it('asks before it closes the stream on the TV', async () => {
        answer = { state: 'busy', by: tv };
        const gate = create();
        await settle();
        expect(gate.blocked()).toBe(true);
        expect(gate.prompt()).toEqual({ kind: 'busy', by: tv });
        expect(guard.take).not.toHaveBeenCalled();
        gate.take();
        await settle();
        expect(guard.take).toHaveBeenCalledWith('http://panel.test/1', tv);
        expect(gate.blocked()).toBe(false);
        expect(gate.prompt()).toBeNull();
    });

    it('says so when the TV does not confirm', async () => {
        answer = { state: 'busy', by: tv };
        guard.take.mockResolvedValueOnce(false);
        const gate = create();
        await settle();
        gate.take();
        await settle();
        expect(gate.prompt()).toEqual({ kind: 'silent', by: tv });
        expect(gate.blocked()).toBe(true);
    });

    it('opens the next episode without asking', async () => {
        const gate = create();
        await settle();
        holding = true;
        playback.set({ streamUrl: 'http://panel.test/2', title: 'Film 2' });
        expect(gate.blocked()).toBe(false);
        await settle();
        expect(guard.check).toHaveBeenCalledTimes(1);
        expect(guard.hold).toHaveBeenCalledTimes(2);
    });

    it('closes when the TV takes over and goes on where it stopped', async () => {
        const gate = create();
        await settle();
        yielded?.(tv);
        expect(close).toHaveBeenCalled();
        expect(gate.blocked()).toBe(true);
        expect(gate.prompt()).toEqual({ kind: 'moved', by: tv });

        startTime.set(900);
        answer = { state: 'busy', by: tv };
        gate.take();
        await settle();
        await settle();
        expect(guard.take).toHaveBeenCalled();
        expect(gate.blocked()).toBe(false);
        expect(gate.playback().startTime).toBe(900);
    });
});
