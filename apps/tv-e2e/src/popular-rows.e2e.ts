import { expect, test } from '@playwright/test';
import { scrollToEnd, start, xtream } from './helpers';

const popular = 'https://popular.example/api/popular';
const movies = ['Copper Rain', 'Not In This Source', 'Black Harbor'];
const series = ['Neon Sparrow', 'Skyline Sentinels', 'Alley Mask'];
const entries = (titles: string[]) =>
    titles.map((title) => ({ titles: [title] }));

test('Home shows what is popular on Rotten Tomatoes and in the source', async ({
    page,
}) => {
    await page.addInitScript((endpoint) => {
        localStorage.setItem('mimet:popular-endpoint', endpoint);
    }, popular);
    await start(page);
    // The source arrives as webOS launch params, once per session.
    await page.addInitScript((url) => {
        if (sessionStorage.getItem('popular-launched')) return;
        sessionStorage.setItem('popular-launched', '1');
        (window as unknown as { PalmSystem: unknown }).PalmSystem = {
            launchParams: JSON.stringify({
                xtream: {
                    name: 'Fixture Source',
                    url,
                    username: 'marketing',
                    password: 'marketing',
                },
            }),
        };
    }, xtream);
    await page.route(popular, (route) =>
        route.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: {
                movies: entries([...movies, 'Open Late']),
                series: entries(series),
            },
        })
    );
    await page.reload();
    // Someone already browsing further down keeps the card in place.
    const card = page.locator('main section').last().locator('.poster-card');
    const main = page.locator('main');
    // Rows further down are drawn as the page nears them.
    await expect(async () => {
        await scrollToEnd(page);
        await card.first().focus({ timeout: 500 });
    }).toPass();
    await scrollToEnd(page);
    // The section, not the card: a focused card is still growing.
    const section = main.locator('section').last();
    const before = await section.boundingBox();
    const films = page.locator('section', {
        has: page.getByRole('heading', {
            name: "Rotten Tomatoes'ta popüler filmler",
        }),
    });
    await expect(films).toHaveCount(1, { timeout: 25000 });
    await expect
        .poll(async () =>
            Math.abs(((await section.boundingBox())?.y ?? 0) - (before?.y ?? 0))
        )
        .toBeLessThan(3);
    await films.scrollIntoViewIfNeeded();
    await expect(films.locator('.poster-card')).toHaveCount(3);
    for (const [index, title] of [
        'Copper Rain',
        'Black Harbor',
        'Open Late',
    ].entries())
        await expect(films.locator('.poster-card').nth(index)).toContainText(
            title
        );
    const shows = page.locator('section', {
        has: page.getByRole('heading', {
            name: "Rotten Tomatoes'ta popüler diziler",
        }),
    });
    await expect(shows.locator('.poster-card')).toHaveCount(3);
    await films.locator('.poster-card').first().focus();
    await page.keyboard.press('Enter');
    await expect(
        page.getByRole('heading', { name: 'Copper Rain' }).first()
    ).toBeVisible();
});
