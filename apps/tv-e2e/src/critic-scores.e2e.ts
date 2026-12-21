import { expect, test } from '@playwright/test';
import { nav, start, xtream } from './helpers';

const ratings = 'https://ratings.example/api/ratings';

test('film details show Rotten Tomatoes critics and audience scores', async ({
    page,
}) => {
    await page.addInitScript((endpoint) => {
        localStorage.setItem('mimet:ratings-endpoint', endpoint);
    }, ratings);
    await start(page);
    // The source arrives as webOS launch params, once per session.
    await page.addInitScript((url) => {
        if (sessionStorage.getItem('rt-launched')) return;
        sessionStorage.setItem('rt-launched', '1');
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
    const asked: URL[] = [];
    await page.route(`${ratings}?**`, (route) => {
        asked.push(new URL(route.request().url()));
        return route.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: {
                found: true,
                critics: 87,
                audience: 54,
                certified: true,
                url: 'https://www.rottentomatoes.com/m/fixture_movie',
            },
        });
    });
    await page.reload();
    await nav(page, 'Movies');
    await page.locator('.poster-card').first().focus();
    await page.keyboard.press('Enter');
    const chips = page.getByRole('list', { name: 'Title information' });
    await expect(
        chips.getByLabel('Rotten Tomatoes critics: 87%', { exact: true })
    ).toContainText('Certified Fresh');
    await expect(
        chips.getByLabel('Rotten Tomatoes audience: 54%', { exact: true })
    ).toBeVisible();
    expect(asked[0]?.searchParams.get('title')).toBeTruthy();
    expect(asked[0]?.searchParams.get('type')).toBe('movie');
});
