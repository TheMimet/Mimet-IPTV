import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revealInRow } from '@iptvnator/tv/ui';

/** A 1000px rail at x=100 holding 448px cards 20px apart, as on the TV. */
function rail(scrollLeft: number) {
    const row = {
        scrollLeft,
        scrollWidth: 8 * 468,
        clientWidth: 1000,
        clientLeft: 0,
        getBoundingClientRect: () => ({ left: 100, right: 1100 }),
    };
    const card = (index: number) => ({
        offsetWidth: 448,
        closest: () => row,
        getBoundingClientRect: () => {
            const left = 100 + index * 468 - row.scrollLeft;
            return { left, width: 448 };
        },
    });
    return { row, card };
}

test('a card mostly on screen at the right edge is scrolled fully into view', () => {
    // Chromium 53 left this card where it was: 300px of it showed.
    const { row, card } = rail(0);
    revealInRow(card(2) as unknown as Element);
    assert.equal(row.scrollLeft, 936 + 448 + 32 - 1000);
});

test('a card cut at the left edge is scrolled back into view', () => {
    const { row, card } = rail(1000);
    revealInRow(card(2) as unknown as Element);
    assert.equal(row.scrollLeft, 936 - 32);
});

test('a card already in view does not move the rail', () => {
    const { row, card } = rail(0);
    revealInRow(card(1) as unknown as Element);
    assert.equal(row.scrollLeft, 0);
});
