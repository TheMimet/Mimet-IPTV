import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_LINK_PAGE, remoteDetour } from '@iptvnator/shared/interfaces';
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
