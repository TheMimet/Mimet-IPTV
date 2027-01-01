import { expect, test, type Page } from '@playwright/test';
import type { Progress, UserData } from '@iptvnator/tv/util';
import { startRelay } from './relay';
import { start, xtream } from './helpers';

/** Stream guard, followed teams, series recap and the weekly list. */
const account = { url: xtream, username: 'marketing', password: 'marketing' };
const DAY = 86_400_000;
const shots = process.env['TV_SHOTS'];
const shoot = async (page: Page, name: string) => {
    if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const cover = (color: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="${color}"/></svg>`;

let relay: Awaited<ReturnType<typeof startRelay>>;
test.beforeEach(async () => {
    relay = await startRelay();
});
test.afterEach(() => relay.close());

async function launch(page: Page, maxConnections = '1', active = '0') {
    await start(page);
    await page.route(`${relay.url}/**`, (route) => route.continue());
    // No other service answers, and no real one is asked.
    await page.route('https://sync.example/**', (route) => route.abort());
    await page.route('https://image.tmdb.org/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: cover('#275947') })
    );
    await page.route('https://api.themoviedb.org/3/**', (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname;
        const turkish = url.searchParams.get('language') === 'tr-TR';
        const titles = [
            'Black Harbor',
            'The Paper Astronaut',
            'Summer Static',
            'House of Tides',
            'Not In This Source',
            'White Room Six',
            'Field Notes',
        ].map((title, id) => ({ id, title, poster_path: `/${id}.jpg` }));
        const json = path.includes('/recommendations')
            ? { results: path.includes('/tv/') ? [] : titles }
            : path.includes('/search/')
              ? {
                    results: [
                        {
                            id: 701,
                            name: url.searchParams.get('query'),
                            first_air_date: '2024-09-01',
                        },
                    ],
                }
              : path.includes('/season/')
                ? {
                      episodes: [1, 2, 3, 4, 5, 6].map((n) => ({
                          episode_number: n,
                          name: `${turkish ? 'Bölüm adı' : 'Episode name'} ${n}`,
                          // The second one exists in English only.
                          overview:
                              turkish && n === 2
                                  ? ''
                                  : `${turkish ? 'Bu bölümün Türkçe özeti' : 'The English summary'}, sayı ${n}.`,
                      })),
                  }
                : { id: 701, overview: 'Dizinin tanıtımı.' };
        return route.fulfill({ json });
    });
    // The page's own clock: a test may have moved it.
    const kickoff = new Date(await page.evaluate(() => Date.now()));
    kickoff.setHours(kickoff.getHours() + 2, 0, 0, 0);
    await page.route('**/player_api.php?**', async (route) => {
        const url = new URL(route.request().url());
        const action = url.searchParams.get('action');
        if (!action || action === 'get_account_info') {
            const response = await route.fetch();
            const json = await response.json();
            json.user_info.max_connections = maxConnections;
            json.user_info.active_cons = active;
            return route.fulfill({ response, json });
        }
        if (/get_(simple_data_table|short_epg)/.test(action)) {
            const from = Math.floor(kickoff.getTime() / 1000);
            const text = (value: string) =>
                Buffer.from(value).toString('base64');
            const id = Number(url.searchParams.get('stream_id'));
            const sides =
                id % 2 ? 'Galatasaray - Örnekspor' : 'Kayserispor - Denemespor';
            return route.fulfill({
                json: {
                    epg_listings: [
                        {
                            id: String(id),
                            title: text(`Süper Lig: ${sides}`),
                            description: text('Canlı'),
                            start_timestamp: String(from + (id % 2) * 1800),
                            stop_timestamp: String(from + 7200),
                        },
                    ],
                },
            });
        }
        return route.fallback();
    });
    await page.addInitScript(
        ({ relayUrl, source }) => {
            localStorage.setItem('mimet:remote-relay', relayUrl);
            localStorage.setItem(
                'mimet:watch-sync-endpoint',
                'https://sync.example/api/sync'
            );
            if (sessionStorage.getItem('launched')) return;
            sessionStorage.setItem('launched', '1');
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
}

/** TMDB on, a film watched, and a series left at S1E4 for 23 days. */
async function seed(page: Page) {
    await page.evaluate(
        async (updated) => {
            const db = await new Promise<IDBDatabase>((resolve) => {
                const request = indexedDB.open('iptvnator-tv-user-data', 1);
                request.onsuccess = () => resolve(request.result);
            });
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction('state', 'readwrite');
                const store = tx.objectStore('state');
                const request = store.get('user');
                request.onsuccess = () => {
                    const saved = request.result as { data: UserData };
                    const { data } = saved;
                    data.tmdb = {
                        ...data.tmdb,
                        enabled: true,
                        apiKey: 'fixture',
                        language: 'tr',
                    };
                    const sourceId = data.sources[0].id;
                    const id = (kind: string, provider: string) =>
                        JSON.stringify([sourceId, 'xtream', kind, provider]);
                    const film: Progress = {
                        item: {
                            id: id('movie', '62009'),
                            sourceId,
                            providerId: '62009',
                            kind: 'movie',
                            title: 'Copper Rain',
                            raw: { stream_id: 62009 },
                        },
                        seconds: 600,
                        duration: 6000,
                        updated: updated + 1000,
                    };
                    const episode: Progress = {
                        item: {
                            id: id('episode', '9999004'),
                            sourceId,
                            providerId: '9999004',
                            kind: 'episode',
                            title: 'Dördüncü',
                            season: 1,
                            episode: 4,
                            seriesTitle: 'Neon Sparrow',
                            parentId: id('series', '72005'),
                            raw: { id: '9999004', container_extension: 'mp4' },
                        },
                        seconds: 600,
                        duration: 2700,
                        updated,
                    };
                    data.history = [film, episode];
                    data.positions = {
                        [film.item.id]: film,
                        [episode.item.id]: episode,
                    };
                    store.put(saved, 'user');
                };
                tx.oncomplete = () => resolve();
                tx.onerror = tx.onabort = () =>
                    reject(new Error('Seed failed'));
            });
            db.close();
        },
        Date.now() - 23.5 * DAY
    );
    await page.reload();
    await expect(page.locator('.resume-card').first()).toBeVisible({
        timeout: 20000,
    });
}

const section = (page: Page, name: string) =>
    page.locator('section', { has: page.getByRole('heading', { name }) });

test('asks before a second stream, and closes the TV when the PC takes over', async ({
    page,
}) => {
    await launch(page);
    const pc = relay.device('pc', account);
    expect((await pc.check()).state).toBe('free');
    let pcClosed = 0;
    await pc.hold({ device: 'pc', kind: 'movie', title: 'Open Late' }, () => {
        pcClosed++;
        void pc.release();
    });
    const streams: string[] = [];
    page.on('request', (request) => {
        if (/\/(live|movie|series)\/marketing\//.test(request.url()))
            streams.push(request.url());
    });

    const watch = async () => {
        await page.locator('.poster-card').first().focus();
        await page.keyboard.press('Enter');
        await page.locator('[data-focus="detail-play"]').click();
    };
    await watch();
    const dialog = page.getByRole('dialog', {
        name: 'Bilgisayarda yayın açık',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Open Late');
    await expect(page.locator('[data-focus="guard-take"]')).toBeFocused();
    expect(streams).toEqual([]);
    await shoot(page, 'tv-1-tek-yayin');

    // "Vazgeç" leaves the PC alone.
    await page.locator('[data-focus="guard-leave"]').click();
    await expect(dialog).toHaveCount(0);
    expect(streams).toEqual([]);
    expect(pcClosed).toBe(0);

    await page.locator('[data-focus="detail-play"]').click();
    await page.locator('[data-focus="guard-take"]').click();
    await expect(page.locator('.native-player.fullscreen')).toBeVisible({
        timeout: 15000,
    });
    expect(pcClosed).toBe(1);
    await expect.poll(() => streams.length).toBeGreaterThan(0);

    // And back: the PC asks, the TV closes at once.
    await expect
        .poll(async () => (await pc.check()).state, { timeout: 15000 })
        .toBe('busy');
    const answer = await pc.check();
    if (answer.state !== 'busy') throw new Error('Not busy');
    expect(answer.by.device).toBe('tv');
    expect(await pc.take(answer.by)).toBe(true);
    await expect(page.locator('.native-player.fullscreen')).toHaveCount(0);
    await expect(
        page.getByRole('dialog', { name: /Yayın bilgisayarda açıldı/ })
    ).toBeVisible();
    pc.leave();
});

test('an account in use elsewhere warns before the stream opens', async ({
    page,
}) => {
    await launch(page, '1', '1');
    await page.locator('.poster-card').first().focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-focus="detail-play"]').click();
    await expect(
        page.getByRole('dialog', { name: 'Hesabın kullanımda görünüyor' })
    ).toBeVisible({ timeout: 20000 });
    await expect(page.locator('[data-focus="guard-leave"]')).toBeFocused();
});

test('a followed team gets its match on top and a reminder', async ({
    page,
}) => {
    // Mid-afternoon in Türkiye: a club match after midnight is taken for a
    // repeat and left out, so in the evening this test would find none.
    const noon = new Date();
    noon.setUTCHours(12, 0, 0, 0);
    await page.clock.setSystemTime(noon);
    await launch(page);
    await page.getByRole('button', { name: 'Bugünkü maçlar' }).click();
    const rows = page.locator('.match-row');
    await expect(rows.first()).toBeVisible({ timeout: 15000 });
    await expect(rows.first()).toContainText('Kayserispor');
    await page.locator('.team-picker button').first().click();
    await page
        .locator('.team-choices button', { hasText: 'Galatasaray' })
        .click();
    await expect(rows.first()).toContainText('Galatasaray');
    await expect(rows.first()).toHaveClass(/is-team/);
    await shoot(page, 'tv-2-takim');
    const reminders = await page.evaluate(() =>
        Object.keys(localStorage)
            .filter((key) => key.includes('reminder'))
            .map((key) => localStorage.getItem(key))
            .join()
    );
    expect(reminders).toContain('Galatasaray');
    expect(reminders).not.toContain('Kayserispor');
});

test('after a long break the recap tells only what came before', async ({
    page,
}) => {
    await launch(page);
    await seed(page);
    await page.locator('.resume-card', { hasText: 'Neon Sparrow' }).focus();
    await page.keyboard.press('Enter');
    await page
        .getByRole('button', { name: /Önceki bölümlerde ne oldu.*23 gün/ })
        .click();
    const dialog = page.getByRole('dialog', { name: /Önceki bölümlerde/ });
    await expect(dialog).toContainText('Türkçe özeti, sayı 3');
    await expect(dialog).toContainText('The English summary, sayı 2');
    await expect(dialog).not.toContainText('sayı 4');
    await expect(
        dialog.getByRole('button', { name: /Devam et/ })
    ).toBeFocused();
    await shoot(page, 'tv-3-onceki-bolumler');
});

test('the weekly list comes from what was watched and is kept', async ({
    page,
}) => {
    await launch(page);
    await seed(page);
    const row = section(page, 'Bu hafta senin için');
    await expect(row).toHaveCount(1, { timeout: 40000 });
    await expect(row.locator('.poster-card')).toHaveCount(6);
    await expect(row).not.toContainText('Not In This Source');
    await expect(row).not.toContainText('Copper Rain');
    await row.locator('.poster-card').first().focus();
    await page.waitForTimeout(400);
    await shoot(page, 'tv-4-senin-icin');
    const kept = await page.evaluate(() =>
        localStorage.getItem('mimet:foryou')
    );
    expect(kept).toContain('Black Harbor');
});
