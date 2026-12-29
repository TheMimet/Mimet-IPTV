import { expect, test, type Page } from '@playwright/test';
import { start, xtream } from './helpers';
import { tvOrigins } from '../ports';

const SHOTS = process.env['TRAKT_SHOTS'];

/** A remote's OK on the element: the open sidebar never steals it. */
const press = (page: Page, selector: string) =>
    page.locator(selector).first().dispatchEvent('click');

async function go(page: Page, label: string) {
    await page
        .getByRole('navigation')
        .getByRole('button', { name: label, exact: true })
        .dispatchEvent('click');
    await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
}

/** Types into a TV field (read-only until OK) as the on-screen keyboard does. */
const type = (field: ReturnType<Page['locator']>, value: string) =>
    field.evaluate((input: HTMLInputElement, text) => {
        input.readOnly = false;
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);

async function addXtream(page: Page) {
    await go(page, 'Sources');
    await page
        .getByRole('button', { name: 'XTREAM', exact: true })
        .dispatchEvent('click');
    await type(page.getByLabel('Name', { exact: true }), 'TV xtream');
    await type(page.getByLabel('Provider URL'), xtream);
    await type(page.getByLabel(/^Username/), 'user1');
    await type(page.getByLabel('Password', { exact: true }), 'pass1');
    await page
        .getByRole('button', { name: 'Save and connect' })
        .dispatchEvent('click');
    await expect(page.locator('.source-form')).toHaveCount(0);
    await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
}

async function names(action: string): Promise<string[]> {
    const response = await fetch(
        `${xtream}/player_api.php?username=user1&password=pass1&action=${action}`
    );
    const rows = (await response.json()) as { name: string }[];
    return rows.map((row) => row.name);
}

/**
 * A stand-in for /api/trakt (apps/phone-link/api/trakt.js): a code first,
 * connected on the second check, then a list where every film and the first
 * two episodes of every series were watched on Trakt.
 */
async function fakeTrakt(page: Page) {
    const [movies, shows] = await Promise.all([
        names('get_vod_streams'),
        names('get_series'),
    ]);
    let connected = false;
    let polls = 0;
    await page.route('**/api/trakt**', async (route) => {
        const request = route.request();
        const body = request.postData()
            ? JSON.parse(request.postData()!)
            : null;
        let answer: unknown = { connected: false };
        if (body?.op === 'start')
            answer = {
                code: 'AB12CD34',
                url: 'https://trakt.example.test/activate',
                device: 'device-1',
                interval: 1,
                expires: 600,
            };
        else if (body?.op === 'poll') {
            connected = ++polls >= 2;
            answer = {
                state: connected ? 'connected' : 'pending',
                user: 'demo',
            };
        } else if (connected)
            answer = {
                connected: true,
                user: 'demo',
                movies: movies.map((t) => ({ t: [t], y: 0, age: 3600_000 })),
                shows: shows.map((t) => ({
                    t: [t],
                    y: 0,
                    age: 3600_000,
                    e: { 1: [1, 2] },
                })),
            };
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify(answer),
        });
    });
}

test('titles watched on Trakt show as watched after connecting with a code', async ({
    page,
}) => {
    await page.addInitScript(
        (endpoint) => localStorage.setItem('mimet:trakt-endpoint', endpoint),
        `${tvOrigins.app}/api/trakt`
    );
    await start(page);
    await fakeTrakt(page);
    await addXtream(page);
    await go(page, 'Settings');
    await press(page, '[data-focus="settings:trakt"]');
    await press(page, '[data-focus="trakt:connect"]');
    await expect(page.locator('.trakt-code-value')).toHaveText('AB12CD34');
    await expect(page.getByText('trakt.example.test/activate')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-tv-trakt-kod.png` });
    await expect(page.locator('.trakt-state')).toContainText('Bağlı: demo', {
        timeout: 20000,
    });
    await expect(page.locator('.trakt-state')).toContainText(
        '640 film ve dizi'
    );
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-tv-trakt-bagli.png` });

    // Episodes 1 and 2 are watched, 3 is next.
    await go(page, 'Series');
    await press(page, '.poster-card');
    const episodes = page.locator('.episode');
    await expect(episodes.nth(0)).toHaveClass(/\bwatched\b/);
    await expect(episodes.nth(1)).toHaveClass(/\bwatched\b/);
    await expect(episodes.nth(2)).not.toHaveClass(/\bwatched\b/);
    await expect(page.locator('[data-focus="detail-play"]')).toContainText(
        /E3|Episode 3|Next/
    );
    if (SHOTS)
        await page.screenshot({ path: `${SHOTS}/3-tv-dizi-izlendi.png` });

    // A film watched on Trakt offers "Watch again".
    await go(page, 'Movies');
    await press(page, '.poster-card');
    await expect(
        page.getByRole('button', { name: 'Watch again' })
    ).toBeVisible();
    if (SHOTS)
        await page.screenshot({ path: `${SHOTS}/4-tv-film-izlendi.png` });
});
