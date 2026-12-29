import { expect, Locator, Page } from '@playwright/test';

export async function checkHorizontalRail(page: Page, row: Locator) {
    await expect(row).toHaveAttribute('data-tv-horizontal', 'true');
    expect(
        await row.evaluate(
            (element) =>
                getComputedStyle(element, '::-webkit-scrollbar').display
        )
    ).toBe('none');
    // This look scrolls with the focus alone and shows no paging arrows.
    await expect(row.locator('..').locator('.rail-arrow')).toHaveCount(0);
    const overflow = await row.evaluate(
        (element) => element.scrollWidth > element.clientWidth + 1
    );
    if (!overflow) return;
    const items = row.locator('button:not(:disabled)');
    await row.evaluate((element) => {
        element.scrollLeft = 0;
    });
    await items.first().focus();
    await page.keyboard.press('ArrowLeft');
    await expect(items.first()).toBeFocused();
    for (let index = 1; index < (await items.count()); index++) {
        await page.keyboard.press('ArrowRight');
        await expect(items.nth(index)).toBeFocused();
    }
    await page.keyboard.press('ArrowRight');
    await expect(items.last()).toBeFocused();
    await expect
        .poll(() => row.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
    // The focused card is never cut off at the edge.
    await expect
        .poll(() =>
            row.evaluate((element) => {
                const focused = element.querySelector(':focus');
                if (!focused) return false;
                const bounds = element.getBoundingClientRect();
                const rect = focused.getBoundingClientRect();
                return (
                    rect.left >= bounds.left - 1 &&
                    rect.right <= bounds.right + 1
                );
            })
        )
        .toBe(true);
    await items.first().focus();
    await page.keyboard.press('ArrowUp');
    await expect(items.first()).not.toBeFocused();
}
