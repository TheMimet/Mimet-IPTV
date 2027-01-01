import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    accountFacts,
    checkAccount,
    noteFailures,
} from '@iptvnator/tv/data-access';
import { XtreamAccountError } from '@iptvnator/portal/xtream/client';

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
} as Storage;

const later = <T>(ms: number, value: () => T) =>
    new Promise<T>((done, fail) =>
        setTimeout(() => {
            try {
                done(value());
            } catch (error) {
                fail(error);
            }
        }, ms)
    );

test('an unanswered account check no longer holds the connection', async () => {
    const started = Date.now();
    let late = false;
    await checkAccount(
        'slow',
        () => later(300, () => ({ user_info: { auth: 1, status: 'Active' } })),
        50,
        () => (late = true)
    );
    assert.ok(Date.now() - started < 250);
    assert.equal(late, true);
    await later(350, () => undefined);
    // The answer that came later is still kept for the health banner.
    assert.ok(accountFacts('slow'));
});

test('a refusal in time still fails the connection', async () => {
    await assert.rejects(
        checkAccount(
            'wrong',
            () =>
                later(10, () => {
                    throw new XtreamAccountError('rejected');
                }),
            200
        ),
        XtreamAccountError
    );
});

test('an expiry that arrives late is noted, not thrown', async () => {
    let lateError: unknown;
    await checkAccount(
        'expired',
        () =>
            later(100, () => {
                throw new XtreamAccountError('expired');
            }),
        20,
        (error) => {
            if (error) lateError = error;
        }
    );
    await later(150, () => undefined);
    assert.ok(lateError instanceof XtreamAccountError);
    assert.equal(accountFacts('expired')?.expired, true);
});

test('a quick answer connects at once', async () => {
    let late = false;
    await checkAccount(
        'fast',
        () => Promise.resolve({ user_info: { auth: 1, status: 'Active' } }),
        200,
        () => (late = true)
    );
    assert.equal(late, false);
});

test('a provider that answers with errors is waited for, and its failure told', async () => {
    const attempt = (ms: number) =>
        noteFailures(
            'down',
            later(ms, () => {
                throw new Error('unavailable');
            })
        );
    await assert.rejects(
        checkAccount('down', () => attempt(10).catch(() => attempt(100)), 50),
        /unavailable/
    );
});
