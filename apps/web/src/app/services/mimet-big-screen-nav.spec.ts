import {
    nextRect,
    padActions,
    PadPresses,
    type NavRect,
} from './mimet-big-screen-nav';

const box = (
    left: number,
    top: number,
    width = 100,
    height = 150
): NavRect => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
});

describe('nextRect', () => {
    const row1 = [box(0, 100), box(110, 100), box(220, 100)];
    const row2 = [box(0, 300), box(110, 300), box(220, 300)];

    it('moves along a row and stops at its end', () => {
        expect(nextRect(row1[0], [...row1.slice(1), ...row2], 'right')).toBe(0);
        expect(nextRect(row1[2], [row1[0], row1[1], ...row2], 'right')).toBe(
            -1
        );
        expect(nextRect(row1[2], [row1[0], row1[1]], 'left')).toBe(1);
        expect(nextRect(row1[2], [box(0, 400)], 'left')).toBe(-1);
        expect(nextRect(row1[2], [box(0, 400)], 'left', true)).toBe(0);
    });

    it('goes to the row below at the same place', () => {
        expect(nextRect(row1[1], row2, 'down')).toBe(1);
        expect(nextRect(row2[2], row1, 'up')).toBe(2);
    });

    it('reaches something that is not exactly below', () => {
        expect(nextRect(row1[2], [box(0, 400)], 'down')).toBe(0);
    });
});

describe('gamepad', () => {
    const pad = (pressed: number[], axes = [0, 0]) => ({
        buttons: Array.from({ length: 16 }, (_, index) => ({
            pressed: pressed.includes(index),
        })),
        axes,
    });

    it('reads the buttons and the stick', () => {
        expect(padActions(pad([0, 14]))).toEqual(['select', 'left']);
        expect(padActions(pad([], [0.1, -0.9]))).toEqual(['up']);
        expect(padActions(pad([], [0.3, 0.3]))).toEqual([]);
    });

    it('repeats a held arrow but not a held button', () => {
        const presses = new PadPresses();
        expect(presses.next(['down', 'select'], 0)).toEqual(['down', 'select']);
        expect(presses.next(['down', 'select'], 200)).toEqual([]);
        expect(presses.next(['down', 'select'], 450)).toEqual(['down']);
        expect(presses.next(['down'], 500)).toEqual([]);
        expect(presses.next([], 510)).toEqual([]);
        expect(presses.next(['down'], 520)).toEqual(['down']);
    });
});
