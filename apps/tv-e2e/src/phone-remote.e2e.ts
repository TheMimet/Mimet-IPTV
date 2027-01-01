import { expect, test } from '@playwright/test';
import {
    openRemote,
    parseRemoteState,
    remoteLinkTopics,
    sealRemote,
    signInAccount,
    watchSyncAccount,
    type RemoteCommand,
    type WatchSyncAccount,
} from '@iptvnator/shared/interfaces';
import { startRelay } from './relay';
import { start, xtream } from './helpers';
// The service as deployed next to the phone link page.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { GET, POST } from '../../phone-link/api/relay.js';

/** The phone as the TV's remote, over a relay on this machine. */
const account = { url: xtream, username: 'marketing', password: 'marketing' };
const topics = remoteLinkTopics(
    watchSyncAccount(
        account.url,
        account.username,
        account.password
    ) as WatchSyncAccount
);
/** The same sign-in, as a phone with another server address knows it. */
const otherAddress = remoteLinkTopics(
    signInAccount(account.username, account.password) as WatchSyncAccount
);

let relay: Awaited<ReturnType<typeof startRelay>>;
test.beforeEach(async () => {
    relay = await startRelay();
});
test.afterEach(() => relay.close());

const press = (command: RemoteCommand, on = topics) =>
    fetch(`${relay.url}/${on.commands}`, {
        method: 'POST',
        body: sealRemote(on, command),
    });
async function answers(on = topics) {
    const log = await fetch(`${relay.url}/${on.state}/json?poll=1&since=12h`);
    return (await log.text())
        .split('\n')
        .filter(Boolean)
        .map((line) =>
            parseRemoteState(openRemote(on, JSON.parse(line).message)?.p)
        );
}

test('a remote opened before the TV app is answered, then steers it', async ({
    page,
}) => {
    await press({ c: 'hello' });
    await start(page);
    // The first connects hang, as on a home network that stalls.
    let held = 0;
    await page.route(`${relay.url}/**`, (route) =>
        /\/sse/.test(route.request().url()) && held++ < 1
            ? undefined
            : route.continue()
    );
    await page.route('https://sync.example/**', (route) => route.abort());
    await page.addInitScript(
        ({ relayUrl, source }) => {
            localStorage.setItem('mimet:remote-relay', relayUrl);
            localStorage.setItem(
                'mimet:watch-sync-endpoint',
                'https://sync.example/api/sync'
            );
            (window as unknown as { PalmSystem: unknown }).PalmSystem = {
                launchParams: JSON.stringify({
                    xtream: { name: 'Örnek Kaynak', ...source },
                }),
            };
        },
        { relayUrl: relay.url, source: account }
    );
    await page.goto('/?lang=tr');
    await expect(page.locator('.poster-card').first()).toBeVisible({
        timeout: 20000,
    });
    await expect
        .poll(async () => (await answers()).length, { timeout: 45000 })
        .toBeGreaterThan(0);
    expect(held).toBeGreaterThan(1);

    await press({ c: 'search', q: 'rain', kind: 'movie' });
    await expect
        .poll(async () => (await answers()).pop()?.view, { timeout: 15000 })
        .toBe('search');

    await press({ c: 'search', q: 'city', kind: 'series' }, otherAddress);
    await expect
        .poll(async () => (await answers(otherAddress)).pop()?.view, {
            timeout: 15000,
        })
        .toBe('search');
});

test('the TV still answers when the relay refuses every message from its network', async ({
    page,
}) => {
    await start(page);
    process.env['MIMET_RELAY'] = relay.url;
    // It lets this network listen, but not send (seen on 2027-01-01).
    let refused = 0;
    await page.route(`${relay.url}/**`, (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        refused++;
        return route.fulfill({
            status: 403,
            headers: { 'Access-Control-Allow-Origin': '*' },
        });
    });
    await page.route('https://detour.example/**', async (route) => {
        const request = route.request();
        const sent = request.method() === 'POST';
        const reply = await (sent ? POST : GET)(
            new Request(request.url(), {
                method: request.method(),
                ...(sent ? { body: request.postData() ?? '' } : {}),
            })
        );
        await route.fulfill({
            status: reply.status,
            headers: Object.fromEntries(reply.headers),
            body: await reply.text(),
        });
    });
    await page.route('https://sync.example/**', (route) => route.abort());
    await page.addInitScript(
        ({ relayUrl, source }) => {
            localStorage.setItem('mimet:remote-relay', relayUrl);
            localStorage.setItem(
                'mimet:relay-detour',
                'https://detour.example/api/relay'
            );
            localStorage.setItem(
                'mimet:watch-sync-endpoint',
                'https://sync.example/api/sync'
            );
            (window as unknown as { PalmSystem: unknown }).PalmSystem = {
                launchParams: JSON.stringify({
                    xtream: { name: 'Örnek Kaynak', ...source },
                }),
            };
        },
        { relayUrl: relay.url, source: account }
    );
    await page.goto('/?lang=tr');
    await expect(page.locator('.poster-card').first()).toBeVisible({
        timeout: 20000,
    });
    await press({ c: 'hello' });
    await expect
        .poll(async () => (await answers()).length, { timeout: 15000 })
        .toBeGreaterThan(0);
    await press({ c: 'search', q: 'rain', kind: 'movie' });
    await expect
        .poll(async () => (await answers()).pop()?.view, { timeout: 15000 })
        .toBe('search');
    // After the first refusal the TV goes around at once.
    expect(refused).toBe(1);
});
