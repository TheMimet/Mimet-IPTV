import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    createLinkPairing,
    finishLinkPairing,
    linkPairingState,
} from '@iptvnator/tv/data-access';
import { parseSourceDraft } from '@iptvnator/tv/util';
import { phoneLinkKeys, sealPhoneLink } from '@iptvnator/shared/interfaces';

/** A tiny in-memory stand-in for the public relay (ntfy-style JSON poll). */
function fakeRelay() {
    const topics = new Map<string, { id: string; message: string }[]>();
    let seq = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
        const url = new URL(String(input));
        const topic = url.pathname.split('/')[1];
        if (init?.method === 'POST') {
            const list = topics.get(topic) ?? [];
            list.push({ id: `m${++seq}`, message: String(init.body) });
            topics.set(topic, list);
            return { ok: true, status: 200, text: async () => '{}' };
        }
        const since = url.searchParams.get('since') ?? '';
        const list = topics.get(topic) ?? [];
        const index = list.findIndex((m) => m.id === since);
        const body = list
            .slice(index + 1)
            .map((m) => JSON.stringify({ ...m, event: 'message' }))
            .join('\n');
        return { ok: true, status: 200, text: async () => body };
    }) as unknown as typeof fetch;
    return {
        topics,
        restore: () => (globalThis.fetch = realFetch),
    };
}

test('TV receives a source typed on the phone page and answers it', async () => {
    const relay = fakeRelay();
    try {
        const session = createLinkPairing('ABCDEFGH');
        assert.equal((await linkPairingState(session)).status, 'waiting');
        const keys = phoneLinkKeys('ABCDEFGH');
        relay.topics.set(keys.topic, [
            { id: 'x1', message: 'not for us' },
            {
                id: 'x2',
                message: sealPhoneLink(phoneLinkKeys('ZZZZZZZZ').key, {
                    source: { provider: 'm3u', url: 'http://a.example/x' },
                }),
            },
            {
                id: 'x3',
                message: sealPhoneLink(keys.key, {
                    v: 1,
                    source: {
                        provider: 'xtream',
                        name: 'Home',
                        url: 'http://tv.example.com:8080',
                        username: 'alice',
                        password: 's3cret',
                    },
                }),
            },
        ]);
        const state = await linkPairingState(session);
        assert.equal(state.status, 'pending');
        // The TV's own validation accepts what the phone sent.
        assert.deepEqual(parseSourceDraft(state.source), {
            name: 'Home',
            provider: 'xtream',
            url: 'http://tv.example.com:8080/',
            username: 'alice',
            password: 's3cret',
        });
        await finishLinkPairing(session, 'saved');
        assert.deepEqual(
            relay.topics.get(keys.ackTopic)?.map((m) => m.message),
            ['saved']
        );
        // A closed session answers nothing more.
        await finishLinkPairing(session, 'cancelled');
        assert.equal(relay.topics.get(keys.ackTopic)?.length, 1);
    } finally {
        relay.restore();
    }
});

test('closing before the phone sent anything sends no answer', async () => {
    const relay = fakeRelay();
    try {
        const session = createLinkPairing('HGFEDCBA');
        await finishLinkPairing(session, 'cancelled');
        assert.equal(relay.topics.size, 0);
    } finally {
        relay.restore();
    }
});
