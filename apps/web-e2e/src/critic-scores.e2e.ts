import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';

const ratings = 'https://ratings.example/api/ratings';

// The static PWA's service worker would hide requests from page.route.
test.use({ serviceWorkers: 'block' });

test('@xtream film details show Rotten Tomatoes scores', async ({
    page,
    request,
}) => {
    await page.addInitScript((endpoint) => {
        localStorage.setItem('mimet:ratings-endpoint', endpoint);
    }, ratings);
    const asked: URL[] = [];
    await page.route(`${ratings}?**`, (route) => {
        asked.push(new URL(route.request().url()));
        return route.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: {
                found: true,
                critics: 92,
                audience: 88,
                certified: true,
                url: 'https://www.rottentomatoes.com/m/fixture_movie',
            },
        });
    });
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
    await page.locator('[data-test-id="header-add-source"]').click();
    const dialog = page.locator('mat-dialog-container');
    await dialog.locator('[data-method="xtream"]').click();
    await dialog.locator('#title').fill('Mock Xtream Portal');
    // The mock listens on IPv4 only.
    await dialog
        .locator('#serverUrl')
        .fill(MOCK_SERVER.replace('localhost', '127.0.0.1'));
    await dialog.locator('#username').fill(DEFAULT_USERNAME);
    await dialog.locator('#password').fill(DEFAULT_PASSWORD);
    await dialog
        .getByRole('button', { name: /^(Add source|Kaynak ekle)$/ })
        .click();
    await page.waitForURL(/xtreams.*vod/);
    const response = await request.get(`${MOCK_SERVER}/player_api.php`, {
        params: {
            username: DEFAULT_USERNAME,
            password: DEFAULT_PASSWORD,
            action: 'get_vod_streams',
        },
    });
    const [movie] = (await response.json()) as {
        category_id: string;
        stream_id: number;
    }[];
    await page.goto(
        `${page.url().replace(/\/vod.*$/, '/vod')}/${movie.category_id}/${movie.stream_id}`
    );
    const critics = page.getByTestId('rt-critics');
    await expect(critics).toContainText('92%');
    await expect(critics).toContainText('Certified Fresh');
    await expect(page.getByTestId('rt-audience')).toContainText('88%');
    await expect(critics.locator('a')).toHaveAttribute(
        'href',
        'https://www.rottentomatoes.com/m/fixture_movie'
    );
    expect(asked[0]?.searchParams.get('type')).toBe('movie');
});
