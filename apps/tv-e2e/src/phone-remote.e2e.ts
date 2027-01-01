import { expect, test } from '@playwright/test';
import {
    openRemote,
    parseRemoteState,
    remoteLinkTopics,
    sealRemote,
    watchSyncAccount,
    type RemoteCommand,
    type WatchSyncAccount,
} from '@iptvnator/shared/interfaces';
import { startRelay } from './relay';
import { start, xtream } from './helpers';

/** The phone as the TV's remote, over a relay on this machine. */
const account = { url: xtream, username: 'marketing', password: 'marketing' };
const topics = remoteLinkTopics(
    watchSyncAccount(
        account.url,
        account.username,
        account.password
    ) as WatchSyncAccount
);

let relay: Awaited<ReturnType<typeof startRelay>>;
test.beforeEach(async () => {
    relay = await startRelay();
});
test.afterEach(() => relay.close());

const press = (command: RemoteCommand) =>
    fetch(`${relay.url}/${topics.commands}`, {
        method: 'POST',
        body: sealRemote(topics, command),
    });
async function answers() {
    const log = await fetch(
        `${relay.url}/${topics.state}/json?poll=1&since=12h`
    );
    return (await log.text())
        .split('\n')
        .filter(Boolean)
        .map((line) =>
            parseRemoteState(openRemote(topics, JSON.parse(line).message)?.p)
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
});
