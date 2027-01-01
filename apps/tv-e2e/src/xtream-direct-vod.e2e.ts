import { expect, test, type Page } from '@playwright/test';
import { addSource, nav, start, xtream } from './helpers';

/** Gives films an address this browser can play. */
async function playableFilm(page: Page) {
    const directUrl = `${xtream}/movie/direct/source/fixture.mp4?token=1778`;
    await page.route('**/player_api.php?**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') !==
            'get_vod_info'
        ) {
            await route.fallback();
            return;
        }
        const response = await route.fetch();
        const body = await response.json();
        body.movie_data.container_extension = null;
        body.movie_data.direct_source = directUrl;
        await route.fulfill({ response, json: body });
    });
    return directUrl;
}

test('Xtream plays an explicit direct movie address without a detail extension', async ({
    page,
}) => {
    await start(page);
    const directUrl = await playableFilm(page);
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect(page.locator('video')).toHaveAttribute('src', directUrl);
    await expect
        .poll(() =>
            page
                .locator('video')
                .evaluate((video: HTMLVideoElement) => video.currentTime)
        )
        .toBeGreaterThan(0.3);
});

test('a film that opens slowly is not asked for a second time until it plays', async ({
    page,
}) => {
    await start(page);
    await playableFilm(page);
    const asked: { type: string; playing: boolean }[] = [];
    let playing = false;
    await page.route(/\/movie\/.+\.(mp4|mkv)/, async (route) => {
        const type = route.request().resourceType();
        asked.push({ type, playing });
        // The provider answers the player late, as on the owner's TV.
        if (type === 'media' && asked.length === 1)
            await new Promise((done) => setTimeout(done, 3_000));
        await route.fallback();
    });
    await addSource(page, 'xtream');
    await nav(page, 'Movies');
    await page.locator('.poster-grid .poster-card').first().click();
    await page.getByRole('button', { name: 'Watch now' }).click();
    await expect
        .poll(
            () =>
                page
                    .locator('video')
                    .evaluate((video: HTMLVideoElement) => video.currentTime),
            { timeout: 15_000, intervals: [50] }
        )
        .toBeGreaterThan(0);
    playing = true;
    const reads = () => asked.filter((request) => request.type === 'fetch');
    expect(reads()).toEqual([]);
    await expect.poll(() => reads().length).toBe(1);
});
