/**
 * Mimet: where the arrow keys go in the big-screen mode. Works on plain
 * rectangles, so the choice can be tested without a page.
 */
export type ArrowDirection = 'left' | 'right' | 'up' | 'down';

export interface NavRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** Sideways distance counts this much more than the distance ahead. */
const SIDE_WEIGHT = 3;
/** Edges may overlap by this much and still count as "next to". */
const SLACK = 6;

/** Gap between two spans on one axis; 0 when they overlap. */
function gap(aFrom: number, aTo: number, bFrom: number, bTo: number): number {
    return Math.max(0, bFrom - aTo, aFrom - bTo);
}

/** Index of the nearest rectangle in that direction, or -1. */
export function nextRect(
    from: NavRect,
    candidates: readonly NavRect[],
    direction: ArrowDirection,
    /** Left and right may leave the row, to reach the side bar. */
    anyRow = false
): number {
    const vertical = direction === 'up' || direction === 'down';
    let best = -1;
    let bestScore = Infinity;
    candidates.forEach((rect, index) => {
        const ahead =
            direction === 'left'
                ? from.left - rect.right
                : direction === 'right'
                  ? rect.left - from.right
                  : direction === 'up'
                    ? from.top - rect.bottom
                    : rect.top - from.bottom;
        if (ahead < -SLACK) return;
        const side = vertical
            ? gap(from.left, from.right, rect.left, rect.right)
            : gap(from.top, from.bottom, rect.top, rect.bottom);
        if (!vertical && side > 0 && !anyRow) return;
        const middle = vertical
            ? Math.abs(rect.left + rect.right - from.left - from.right) / 2
            : Math.abs(rect.top + rect.bottom - from.top - from.bottom) / 2;
        const score = Math.max(0, ahead) + side * SIDE_WEIGHT + middle * 0.05;
        if (score < bestScore) {
            bestScore = score;
            best = index;
        }
    });
    return best;
}

/** Standard gamepad buttons used by the mode. */
export type PadAction =
    | ArrowDirection
    | 'select'
    | 'back'
    | 'play'
    | 'channel-up'
    | 'channel-down'
    | 'mode';

const PAD_BUTTONS: Readonly<Record<number, PadAction>> = {
    0: 'select',
    1: 'back',
    2: 'play',
    4: 'channel-down',
    5: 'channel-up',
    9: 'mode',
    12: 'up',
    13: 'down',
    14: 'left',
    15: 'right',
};
const STICK = 0.6;

/** What is held on the pad now; the left stick counts as arrows. */
export function padActions(pad: {
    readonly buttons: readonly { readonly pressed: boolean }[];
    readonly axes: readonly number[];
}): PadAction[] {
    const held = new Set<PadAction>();
    pad.buttons.forEach((button, index) => {
        if (button.pressed && PAD_BUTTONS[index]) held.add(PAD_BUTTONS[index]);
    });
    const [x = 0, y = 0] = pad.axes;
    if (Math.max(Math.abs(x), Math.abs(y)) > STICK) {
        if (Math.abs(x) > Math.abs(y)) held.add(x > 0 ? 'right' : 'left');
        else held.add(y > 0 ? 'down' : 'up');
    }
    return [...held];
}

const REPEAT_AFTER_MS = 420;
const REPEAT_EVERY_MS = 130;
const REPEATS: ReadonlySet<PadAction> = new Set([
    'left',
    'right',
    'up',
    'down',
]);

/** Turns held buttons into presses: once, then repeated for the arrows. */
export class PadPresses {
    private readonly due = new Map<PadAction, number>();

    next(held: readonly PadAction[], now: number): PadAction[] {
        for (const action of [...this.due.keys()])
            if (!held.includes(action)) this.due.delete(action);
        return held.filter((action) => {
            const at = this.due.get(action);
            if (at === undefined) {
                this.due.set(action, now + REPEAT_AFTER_MS);
                return true;
            }
            if (!REPEATS.has(action) || now < at) return false;
            this.due.set(action, now + REPEAT_EVERY_MS);
            return true;
        });
    }
}
