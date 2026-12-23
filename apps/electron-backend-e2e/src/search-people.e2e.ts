import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/** Mimet: an actor's name in the global search leads to their titles. */
test('@search @electron the global search finds a person and opens their titles', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const credentials = { username: 'marketing', password: 'marketing' };
    const fixture = await fetchXtreamVodFixture(request, credentials);
    const title = getXtreamTitle(fixture.items[0]);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const path = new URL(route.request().url()).pathname;
            const credit = { id: 1, media_type: 'movie', title };
            return route.fulfill({
                json: path.endsWith('/search/person')
                    ? {
                          results: [
                              {
                                  id: 9,
                                  name: 'Örnek Oyuncu',
                                  popularity: 5,
                                  known_for: [{ title }],
                              },
                          ],
                      }
                    : path.endsWith('/person/9')
                      ? {
                            id: 9,
                            name: 'Örnek Oyuncu',
                            combined_credits: { cast: [credit], crew: [] },
                        }
                      : { results: [] },
            });
        });
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, credentials);
        await page.waitForURL(/\/workspace\/xtreams\//);

        // The app starts in Turkish: found by address, not by label.
        await page.locator('a[href$="/workspace/search"]').first().click();
        await fillWorkspaceSearch(page, 'ornek oyuncu');
        const person = page
            .getByTestId('search-people')
            .getByRole('button', { name: /Örnek Oyuncu/ });
        await expect(person).toBeVisible();
        await expect(page.locator('app-state-view')).toHaveCount(0);
        if (process.env['PEOPLE_SHOT'])
            await page.screenshot({ path: process.env['PEOPLE_SHOT'] });
        await person.click();
        await expect(
            page.getByRole('heading', { name: 'Örnek Oyuncu' })
        ).toBeVisible();
        await expect(page.locator('app-title-results')).toContainText(title);
    } finally {
        await closeElectronApp(app);
    }
});
