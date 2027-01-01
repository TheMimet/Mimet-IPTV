import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    PHONE_LINK_PAGE,
    relayWay,
    remoteDetour,
} from '@iptvnator/shared/interfaces';
// The service as deployed next to the phone link page.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { GET, POST } from '../../../apps/phone-link/api/relay.js';

const commands = `mimet-rc-${'0a'.repeat(14)}`;
const state = `mimet-rs-${'0b'.repeat(14)}`;
const at = (query: string) => `https://service.example/api/relay?${query}`;

test('the detour passes sealed messages on, and only the remote’s', async (t) => {
    const asked: string[] = [];
    const relay = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => (body += chunk));
        request.on('end', () => {
            asked.push(`${request.method} ${request.url} ${body}`);
            if (body === 'm1.limit') response.statusCode = 429;
            response.end('{"event":"message"}\n');
        });
    });
    await new Promise<void>((done) => relay.listen(0, '127.0.0.1', done));
    process.env['MIMET_RELAY'] =
        `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
    t.after(() => {
        delete process.env['MIMET_RELAY'];
        relay.close();
    });
    const post = (query: string, body: string) =>
        POST(new Request(at(query), { method: 'POST', body }));

    const sent = await post(`t=${commands}&why=direct-0`, 'm1.sealed');
    assert.equal(sent.status, 200);
    assert.equal(sent.headers.get('access-control-allow-origin'), '*');
    const read = await GET(new Request(at(`t=${state},${commands}&since=17`)));
    assert.equal(await read.text(), '{"event":"message"}\n');
    assert.deepEqual(asked, [
        `POST /${commands} m1.sealed`,
        `GET /${state},${commands}/json?poll=1&since=17 `,
    ]);
    assert.equal((await post(`t=${commands}`, 'm1.limit')).status, 429);
    const guard = commands.replace('-rc-', '-rg-');
    assert.equal((await post(`t=${guard}`, 'm1.x')).status, 200);

    asked.length = 0;
    for (const query of ['t=somebody-elses', 't=', `t=${state}&since=1%261`])
        assert.equal((await GET(new Request(at(query)))).status, 400, query);
    assert.equal((await post(`t=${commands},${state}`, 'x')).status, 400);
    assert.equal((await post(`t=${commands}`, 'x'.repeat(5000))).status, 400);
    assert.deepEqual(asked, []);
});

test('tests and a relay of one’s own stay off the real service', () => {
    const host = (kept: Record<string, string>, webdriver = false) => ({
        localStorage: {
            getItem: (key: string) => kept[key] ?? null,
            setItem: () => undefined,
        },
        navigator: { webdriver },
    });
    assert.equal(remoteDetour(host({})), `${PHONE_LINK_PAGE}/api/relay`);
    assert.equal(remoteDetour(host({}, true)), null);
    assert.equal(remoteDetour(host({ 'mimet:remote-relay': 'x' })), null);
    assert.equal(
        remoteDetour(
            host({ 'mimet:remote-relay': 'x', 'mimet:relay-detour': 'y' })
        ),
        'y'
    );
});

test('what the relay refuses goes around it, listening stays direct', async () => {
    const asked: string[] = [];
    let now = 0;
    let answer: (url: string) => number = () => 200;
    const way = relayWay(
        'https://relay.example',
        'https://service.example/r',
        async (url, init) => {
            asked.push(`${init?.method ?? 'GET'} ${url}`);
            const status = url.startsWith('https://service')
                ? 200
                : answer(url);
            if (!status) throw new Error('blocked');
            return { ok: status === 200, status, text: async () => url };
        },
        () => now
    );
    const post = () =>
        way.fetch(`https://relay.example/${commands}`, {
            method: 'POST',
            body: 'm1.x',
        });
    const direct = `POST https://relay.example/${commands}`;
    const around = `https://service.example/r?t=${commands}&why=direct-403`;

    await post();
    assert.deepEqual(asked.splice(0), [direct]);
    assert.equal(
        way.beacon(`https://relay.example/${commands}`),
        direct.slice(5)
    );

    answer = () => 403;
    assert.equal((await post()).ok, true);
    await post();
    assert.deepEqual(asked.splice(0), [
        direct,
        `POST ${around}`,
        `POST ${around}`,
    ]);
    assert.equal(way.beacon(`https://relay.example/${commands}`), around);

    answer = () => 200;
    const read = `https://relay.example/${commands}/json?poll=1&since=12h`;
    await way.fetch(read);
    assert.deepEqual(asked.splice(0), [`GET ${read}`]);
    answer = () => 0;
    await way.fetch(read);
    assert.equal(
        asked.splice(0).pop(),
        `GET https://service.example/r?t=${commands}&since=12h&why=direct-0`
    );

    now += 6 * 60_000;
    answer = () => 200;
    await post();
    assert.deepEqual(asked, [direct], 'the relay is tried again');
});
