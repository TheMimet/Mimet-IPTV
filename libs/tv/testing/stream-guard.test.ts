import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    StreamGuard,
    streamGuardTopics,
    watchSyncAccount,
    type StreamGuardDevice,
    type StreamGuardHolder,
    type StreamGuardUsage,
} from '@iptvnator/shared/interfaces';

/** One relay topic with a clock that only moves when somebody waits. */
function lab() {
    const account = watchSyncAccount('http://tv.example:80', 'u1', 'p1');
    assert.ok(account);
    const topics = streamGuardTopics(account);
    let time = 1_800_000_000_000;
    let down = false;
    const lines: { id: string; line: string }[] = [];
    const listeners: { from: number; line: (l: string) => void }[] = [];
    let posts = 0;
    const tick = () => new Promise<void>((done) => setImmediate(done));
    function device(
        kind: StreamGuardDevice,
        usage?: () => Promise<StreamGuardUsage | null>
    ) {
        const data = new Map<string, string>();
        let deaf = false;
        const guard = new StreamGuard({
            topics,
            device: kind,
            relay: 'http://relay.test',
            store: {
                getItem: (k) => data.get(k) ?? null,
                setItem: (k, v) => void data.set(k, v),
            },
            usage,
            now: () => time,
            wait: async (ms) => {
                // Timeouts lose against the relay's instant answers.
                for (let i = 0; i < 12; i++) await tick();
                time += ms;
            },
            fetch: async (url, init) => {
                if (down) throw new Error('offline');
                if (init) {
                    posts++;
                    const id = `m${lines.length}`;
                    const line = JSON.stringify({
                        id,
                        time: Math.floor(time / 1000),
                        event: 'message',
                        message: init.body,
                    });
                    lines.push({ id, line });
                    listeners.slice().forEach((l) => l.line(line));
                    return { ok: true, text: async () => line };
                }
                const since = /since=(\w+)/.exec(url)?.[1] ?? '';
                const at = lines.findIndex((l) => l.id === since);
                return {
                    ok: true,
                    text: async () =>
                        lines
                            .slice(at + 1)
                            .map((l) => l.line)
                            .join('\n'),
                };
            },
            listen: (_url, line) => {
                const entry = {
                    from: 0,
                    line: (l: string) => (deaf ? undefined : line(l)),
                };
                listeners.push(entry);
                return () => {
                    listeners.splice(listeners.indexOf(entry), 1);
                };
            },
        });
        return { guard, unplug: () => (deaf = true) };
    }
    return {
        device,
        tick: async () => {
            for (let i = 0; i < 5; i++) await tick();
        },
        posts: () => posts,
        text: () => lines.map((l) => l.line).join(''),
        later: (ms: number) => (time += ms),
        cut: () => (down = true),
    };
}
const film = { kind: 'movie' as const, title: 'Film A' };

test('A second device learns who streams, and takes over', async () => {
    const l = lab();
    const tv = l.device('tv').guard;
    const pc = l.device('pc').guard;
    assert.equal((await tv.check()).state, 'free');
    let stopped: StreamGuardHolder | undefined;
    tv.hold({ device: 'tv', ...film }, (by) => (stopped = by));
    await l.tick();
    const answer = await pc.check();
    assert.equal(answer.state, 'busy');
    if (answer.state !== 'busy') return;
    assert.equal(answer.by.device, 'tv');
    assert.equal(answer.by.title, 'Film A');
    assert.equal(stopped, undefined);
    assert.equal(await pc.take(answer.by), true);
    assert.equal(stopped?.device, 'pc');
    assert.equal(tv.holding, false);
    // The relay sees no title and no account.
    assert.ok(!l.text().includes('Film A'));
    pc.hold({ device: 'pc', ...film }, () => undefined);
    await l.tick();
    assert.equal((await tv.check()).state, 'busy');
    pc.leave();
});

test('Zapping and the next episode send nothing to the relay', async () => {
    const l = lab();
    const tv = l.device('tv').guard;
    tv.hold({ device: 'tv', kind: 'live', title: 'Kanal 1' }, () => undefined);
    await l.tick();
    tv.release();
    tv.hold({ device: 'tv', kind: 'live', title: 'Kanal 2' }, () => undefined);
    tv.release();
    tv.hold({ device: 'tv', kind: 'live', title: 'Kanal 3' }, () => undefined);
    await l.tick();
    assert.equal(l.posts(), 1);
    const answer = await l.device('phone').guard.check();
    assert.ok(answer.state === 'busy' && answer.by.title === 'Kanal 3');
    tv.leave();
});

test('A stream that just closed gives way at once', async () => {
    const l = lab();
    const tv = l.device('tv').guard;
    tv.hold({ device: 'tv', ...film }, () => undefined);
    await l.tick();
    tv.release();
    const pc = l.device('pc', async () => ({ active: 1, max: 1 })).guard;
    assert.equal((await pc.check()).state, 'free');
});

test('A TV switched off mid-film does not lock the account', async () => {
    const l = lab();
    const tv = l.device('tv');
    tv.guard.hold({ device: 'tv', ...film }, () => undefined);
    await l.tick();
    tv.unplug();
    let active = 1;
    const pc = l.device('pc', async () => ({ active, max: 1 })).guard;
    const still = await pc.check();
    assert.ok(still.state === 'silent' && still.by?.title === 'Film A');
    active = 0;
    assert.equal((await pc.check()).state, 'free');
    tv.guard.leave();
});

test('The panel count speaks for devices without the guard', async () => {
    const l = lab();
    const used = l.device('pc', async () => ({ active: 1, max: 1 })).guard;
    assert.equal((await used.check()).state, 'silent');
    const two = l.device('pc', async () => ({ active: 1, max: 2 })).guard;
    assert.equal((await two.check()).state, 'free');
    const mute = l.device('pc', async () => null).guard;
    assert.equal((await mute.check()).state, 'free');
});

test('Of two that start together, only the later one goes on', async () => {
    const l = lab();
    const tv = l.device('tv').guard;
    const pc = l.device('pc').guard;
    const ended: string[] = [];
    assert.equal((await tv.check()).state, 'free');
    assert.equal((await pc.check()).state, 'free');
    tv.hold({ device: 'tv', ...film }, () => ended.push('tv'));
    await l.tick();
    pc.hold({ device: 'pc', ...film }, () => ended.push('pc'));
    await l.tick();
    assert.deepEqual(ended, ['tv']);
    assert.equal(pc.holding, true);
    pc.leave();
});

test('Without the relay the count decides; without both, playing goes on', async () => {
    const l = lab();
    l.cut();
    const pc = l.device('pc').guard;
    assert.equal((await pc.check()).state, 'free');
    const busy = l.device('pc', async () => ({ active: 1, max: 1 })).guard;
    assert.equal((await busy.check()).state, 'silent');
});
