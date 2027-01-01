import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    RELAY_CONNECT_MS,
    RELAY_SILENCE_MS,
    listenToRelay,
    remoteCommandNow,
} from '@iptvnator/shared/interfaces';

class FakeSource {
    static all: FakeSource[] = [];
    onopen: (() => void) | undefined;
    onmessage: ((event: { data: string }) => void) | undefined;
    onerror: (() => void) | undefined;
    readyState = 0;
    closed = false;
    named: Record<string, (event: { data?: string }) => void> = {};
    constructor() {
        FakeSource.all.push(this);
    }
    addEventListener(name: string, run: (event: { data?: string }) => void) {
        this.named[name] = run;
    }
    close() {
        this.closed = true;
    }
}

function lab(t: { mock: typeof import('node:test').mock }) {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    FakeSource.all = [];
    const heard: { data: string; age: number }[] = [];
    const lost: string[] = [];
    let opened = 0;
    const listener = listenToRelay(
        'http://relay/x/sse',
        () => new FakeSource(),
        {
            line: (data, age) => heard.push({ data, age }),
            opened: () => opened++,
            lost: (reason) => lost.push(reason),
        }
    );
    return {
        listener,
        heard,
        lost,
        opened: () => opened,
        last: () => FakeSource.all[FakeSource.all.length - 1],
        pass: (ms: number) => t.mock.timers.tick(ms),
    };
}

test('a connection that fell silent is opened anew', (t) => {
    const l = lab(t as never);
    const first = l.last();
    first.onopen?.();
    for (let i = 0; i < 6; i++) {
        l.pass(45_000);
        first.named['keepalive']({ data: '{"time":1}' });
    }
    assert.equal(FakeSource.all.length, 1);
    l.pass(RELAY_SILENCE_MS + 10_000);
    assert.equal(first.closed, true);
    assert.equal(FakeSource.all.length, 2);
    assert.deepEqual(l.lost, ['silent']);
    l.last().onopen?.();
    assert.equal(l.opened(), 2);
    l.listener.close();
    l.pass(600_000);
    assert.equal(FakeSource.all.length, 2);
});

test('a connect that hangs is given up; a refused one waits a little', (t) => {
    const l = lab(t as never);
    l.pass(RELAY_CONNECT_MS);
    assert.deepEqual(l.lost, ['stalled']);
    assert.equal(FakeSource.all.length, 2);
    l.last().readyState = 2;
    l.last().onerror?.();
    l.pass(4_000);
    assert.equal(FakeSource.all.length, 2);
    l.pass(1_000);
    assert.equal(FakeSource.all.length, 3);
    l.listener.close();
});

test('back on screen, a stale connection is replaced at once', (t) => {
    const l = lab(t as never);
    l.last().onopen?.();
    l.pass(20_000);
    l.listener.wake();
    assert.equal(FakeSource.all.length, 1);
    l.pass(40_000);
    l.listener.wake();
    assert.equal(FakeSource.all.length, 2);
    l.listener.close();
});

test('age goes by the relay clock, not the device clock', (t) => {
    const l = lab(t as never);
    l.last().named['open']({ data: '{"time":1800000000,"event":"open"}' });
    l.last().onmessage?.({ data: '{"time":1799999970}' });
    l.pass(5_000);
    l.last().onmessage?.({ data: '{"time":1800000005}' });
    assert.deepEqual(
        l.heard.map((h) => Math.round(h.age)),
        [30, 0]
    );
    l.listener.close();
});

test('an old key press only says that a remote is there', () => {
    const open = {
        c: 'open' as const,
        item: { kind: 'movie' as const, id: '1', title: 'F' },
    };
    assert.deepEqual(remoteCommandNow({ c: 'toggle' }, 3), { c: 'toggle' });
    assert.deepEqual(remoteCommandNow({ c: 'toggle' }, 30), { c: 'hello' });
    assert.equal(remoteCommandNow(open, 30), open);
    assert.deepEqual(remoteCommandNow(open, 90), { c: 'hello' });
});
