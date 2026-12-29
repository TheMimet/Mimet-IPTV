import { tvOrigins, tvPorts } from '../ports';
import { expect, Page, Locator } from '@playwright/test';
import { resolve } from 'node:path';
import { workspaceRoot } from '@nx/devkit';
export const backend = tvOrigins.backend;
export const xtream = tvOrigins.xtream;
export const stalker = tvOrigins.stalker;

export async function fillTvField(field: Locator, value: string) {
    await field.click();
    await field.fill(value);
}

export async function backFromPlayback(page: Page) {
    const player = page.locator('.native-player.fullscreen');
    await page.keyboard.press('Escape');
    if (await player.isVisible()) await page.keyboard.press('Escape');
    await expect(player).toHaveCount(0);
}

export async function disableUpNextAndAutoplay(page: Page) {
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: 'Playback' }).click();
    await page.getByLabel('Autoplay next episode').uncheck();
    await page.getByLabel('"Up next" card').uncheck();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
}

export async function cardAction(
    page: Page,
    card: Locator,
    name: string | RegExp = /^(Resume|Watch again|Watch now|Watch live)$/
) {
    await card.click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name, exact: true })
        .click();
}
/** Runs a rare viewing action from a detail page's ⋯ or episode options. */
export async function moreAction(
    page: Page,
    name: string,
    opener = '[data-focus="detail-more"]'
) {
    await page.locator(opener).click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name, exact: true })
        .click();
}
/**
 * A clicked menu entry keeps the focus, so the menu stays wide over the page.
 * Moving the pointer onto the page narrows it, as with the Magic Remote.
 */
export async function pointAwayFromMenu(page: Page) {
    await page.addLocatorHandler(
        page.locator('aside.nav-open'),
        async () => {
            await page.mouse.move(900, 4);
            await page.mouse.move(902, 4);
        },
        { noWaitAfter: true }
    );
}
export async function start(page: Page) {
    await pointAwayFromMenu(page);
    await page.route('**/*', async (route) => {
        const url = route.request().url();
        if (url.includes('/tv-test-media.webm')) {
            await route.fulfill({
                path: resolve(
                    workspaceRoot,
                    'apps/web-e2e/src/fixtures/playback/episode.webm'
                ),
                contentType: 'video/webm',
            });
            return;
        }
        if (
            /\/(live|movie|series)\/[^/]+\/[^/]+\//.test(url) ||
            url.includes('example.channels') ||
            (url.includes('/stream/') && !url.includes('/stalker?'))
        ) {
            await route.fulfill({
                status: 302,
                headers: {
                    Location: `${xtream}/tv-test-media.webm`,
                    'Access-Control-Allow-Origin': '*',
                },
            });
            return;
        }
        if (
            /^https?:\/\//.test(url) &&
            !(
                new URL(url).protocol === 'http:' &&
                ['localhost', '127.0.0.1'].includes(new URL(url).hostname) &&
                Object.values(tvPorts).includes(Number(new URL(url).port))
            )
        ) {
            await route.abort();
            return;
        }
        await route.continue();
    });
    await page.goto('/');
    await expect(
        page.getByRole('heading', { name: 'Sources', exact: true })
    ).toBeVisible();
}
export async function addSource(
    page: Page,
    type: 'xtream' | 'stalker' | 'm3u',
    options: {
        name?: string;
        url?: string;
        username?: string;
        password?: string;
        mac?: string;
        /** Home server address; empty saves the source for direct/device requests. */
        backend?: string;
        /** False when the provider is expected to refuse the account. */
        connects?: boolean;
        /** Requests go through the home server, which keeps whole lists. */
        server?: boolean;
    } = {}
) {
    await page
        .getByRole('navigation')
        .getByRole('button', { name: 'Sources' })
        .click();
    await page
        .getByRole('button', { name: type.toUpperCase(), exact: true })
        .click();
    // Only Stalker sources show the home server field on this TV.
    const backendField = page.getByLabel('Mimet-IPTV backend URL');
    if (await backendField.count())
        await fillTvField(backendField, options.backend ?? backend);
    await fillTvField(
        page.getByLabel('Name', { exact: true }),
        options.name ?? `TV ${type}`
    );
    await fillTvField(
        page.getByLabel(type === 'm3u' ? 'Playlist URL' : 'Provider URL'),
        options.url ??
            (type === 'stalker'
                ? `${stalker}/server/load.php`
                : type === 'm3u'
                  ? `${xtream}/playlist.m3u`
                  : xtream)
    );
    if (type !== 'm3u') {
        await fillTvField(
            page.getByLabel(/^Username/),
            options.username ?? (type === 'xtream' ? 'user1' : '')
        );
        await fillTvField(
            page.getByLabel('Password', { exact: true }),
            options.password ?? (type === 'xtream' ? 'pass1' : '')
        );
    }
    if (type === 'stalker')
        await fillTvField(
            page.getByLabel('MAC address'),
            options.mac ?? '00:1a:79:00:00:03'
        );
    await page.getByRole('button', { name: 'Save and connect' }).click();
    await expect(page.locator('.source-form')).toHaveCount(0);
    await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
    if (options.server) await useHomeServer(page);
    if (options.connects !== false)
        await expect(page.locator('.error')).toBeHidden();
}
/** Deletes the lists the TV stored, so the next load downloads them again. */
export async function forgetStoredLists(page: Page) {
    await page.evaluate(async () => {
        // The index naming the saved lists, and each list's own database.
        const names = (await indexedDB.databases())
            .map((database) => database.name ?? '')
            .filter(
                (name) =>
                    name === 'iptvnator-tv-lists' ||
                    name.startsWith('iptvnator-tv-list-')
            );
        for (const name of names)
            await new Promise<void>((resolve, reject) => {
                const request = indexedDB.deleteDatabase(name);
                request.onsuccess = () => resolve();
                request.onerror = () => reject(request.error);
            });
    });
}
/** Answers the test playlist's own address, which the TV downloads itself. */
export async function servePlaylist(
    page: Page,
    items: { name: string; url: string; group?: string }[]
) {
    const lines = items.map(
        ({ name, url, group }) =>
            `#EXTINF:-1${group ? ` group-title="${group}"` : ''},${name}\n${url}`
    );
    await page.route(`${xtream}/playlist.m3u`, (route) =>
        route.fulfill({
            contentType: 'audio/x-mpegurl',
            body: ['#EXTM3U', ...lines].join('\n'),
        })
    );
}
/** Every source of this TV now connects through the home server. */
async function useHomeServer(page: Page) {
    await nav(page, 'Settings');
    await page.getByRole('tab', { name: /Connection/ }).click();
    await fillTvField(page.getByLabel('Backend URL'), backend);
    await page.getByRole('button', { name: 'Check and connect' }).click();
    await expect(page.locator('.connection-status')).toHaveText('Connected');
    await expect(page.locator('.loading')).toBeHidden({ timeout: 25000 });
    await nav(page, 'Home');
}
/** The home server field belongs to Stalker sources: the others connect directly. */
export async function connectHomeServer(page: Page, url = backend) {
    await page.getByRole('button', { name: 'STALKER', exact: true }).click();
    await fillTvField(page.getByLabel('Mimet-IPTV backend URL'), url);
    await page.getByRole('button', { name: 'Check and connect' }).click();
}
export async function nav(page: Page, label: string, openAllChannels = true) {
    await page
        .getByRole('navigation')
        .getByRole('button', { name: label, exact: true })
        .click();
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve())
                )
            )
    );
    await expect(page.locator('.loading')).toBeHidden();
    if (label === 'TV' && openAllChannels) {
        await page.locator('[data-focus="live-category:"]').click();
        await expect(
            page.locator('.channel-pane-header button').first()
        ).toBeVisible();
        await expect(page.locator('.channel').first()).toBeFocused();
    }
}

/** Exercise the TV picker instead of bypassing it with selectOption. */
export async function chooseTv(
    page: Page,
    label: string,
    value: string | { label: string }
) {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    if (typeof value === 'object') {
        await dialog
            .getByRole('option', { name: value.label, exact: true })
            .click();
    } else {
        const options = dialog.getByRole('option');
        let matched = false;
        for (const option of await options.all()) {
            if ((await option.getAttribute('data-value')) === value) {
                await option.click();
                matched = true;
                break;
            }
        }
        expect(matched, `TV option exists in ${label}`).toBe(true);
    }
    await expect(dialog).toBeHidden();
}

export const scrollToEnd = (page: Page) =>
    page.locator('main').evaluate((e) => {
        e.scrollTop = e.scrollHeight;
    });
/**
 * Holds the next film page a Stalker portal is asked for. Xtream lists append
 * from memory, so only a portal can answer an append late.
 */
export async function holdAppend(page: Page) {
    let release!: () => void;
    let begin!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const started = new Promise<void>((resolve) => (begin = resolve));
    let once = true;
    await page.route(`${backend}/stalker?**`, async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
            !once ||
            params.get('action') !== 'get_ordered_list' ||
            Number(params.get('p')) < 2
        )
            return route.fallback();
        once = false;
        const response = await route.fetch();
        begin();
        await held;
        await route.fulfill({ response }).catch(() => undefined);
    });
    return { started, release };
}
