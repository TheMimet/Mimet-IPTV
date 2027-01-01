import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
    StreamGuard,
    streamGuardTopics,
    watchSyncAccount,
    type StreamGuardDevice,
} from '@iptvnator/shared/interfaces';

/** The part of ntfy the stream guard uses, on this machine only. */
export async function startRelay() {
    const lines: { id: string; topic: string; line: string }[] = [];
    const open: { topics: string[]; response: ServerResponse }[] = [];
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        const url = new URL(request.url ?? '/', 'http://relay');
        const [, topic, mode] = url.pathname.split('/');
        if (request.method === 'POST') {
            let body = '';
            request.on('data', (chunk) => (body += chunk));
            request.on('end', () => {
                const id = `m${lines.length + 1}`;
                const line = JSON.stringify({
                    id,
                    time: Math.floor(Date.now() / 1000),
                    event: 'message',
                    message: body,
                });
                lines.push({ id, topic, line });
                open.filter((one) => one.topics.includes(topic ?? '')).forEach(
                    (one) => one.response.write(`data: ${line}\n\n`)
                );
                response.end(line);
            });
            return;
        }
        const since = url.searchParams.get('since');
        const at = lines.findIndex((one) => one.id === since);
        const topics = (topic ?? '').split(',');
        // Without `since` only what comes from now on, as on the real relay.
        const missed = since
            ? lines.slice(at + 1).filter((l) => topics.includes(l.topic))
            : [];
        if (mode === 'sse') {
            response.setHeader('Content-Type', 'text/event-stream');
            const time = Math.floor(Date.now() / 1000);
            response.write(
                `event: open\ndata: ${JSON.stringify({ id: 'o', time, event: 'open' })}\n\n`
            );
            missed.forEach((l) => response.write(`data: ${l.line}\n\n`));
            open.push({ topics, response });
            return;
        }
        response.end(missed.map((l) => l.line).join('\n'));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return {
        url,
        close: () => {
            open.forEach((one) => one.response.end());
            server.close();
        },
        /** Another device of the same account. */
        device(
            kind: StreamGuardDevice,
            source: { url: string; username: string; password: string }
        ) {
            const account = watchSyncAccount(
                source.url,
                source.username,
                source.password
            );
            if (!account) throw new Error('No account');
            const topics = streamGuardTopics(account);
            const kept = new Map<string, string>();
            const guard = new StreamGuard({
                topics,
                device: kind,
                relay: url,
                store: {
                    getItem: (key) => kept.get(key) ?? null,
                    setItem: (key, value) => void kept.set(key, value),
                },
                fetch: (address, init) => fetch(address, init),
                listen: (address, line) => {
                    const abort = new AbortController();
                    void (async () => {
                        const reply = await fetch(address, {
                            signal: abort.signal,
                        });
                        const reader = reply.body?.getReader();
                        const decoder = new TextDecoder();
                        let text = '';
                        for (;;) {
                            const part = await reader?.read();
                            if (!part || part.done) return;
                            text += decoder.decode(part.value, {
                                stream: true,
                            });
                            const events = text.split('\n\n');
                            text = events.pop() ?? '';
                            for (const event of events)
                                if (event.startsWith('data: '))
                                    line(event.slice(6));
                        }
                    })().catch(() => undefined);
                    return () => abort.abort();
                },
            });
            return guard;
        },
    };
}
