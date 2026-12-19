/** Room kept beside a focused card for its focus scale and ring. */
const EDGE = 32;

/**
 * Scrolls the horizontal rail holding `target` until the whole card shows.
 * Chromium 53 (webOS 4.5) treats an element with 32px or more on screen as
 * visible and does not scroll sideways, so a focused card at the rail's
 * edge stayed cut off there. This sets scrollLeft itself on every engine.
 */
export function revealInRow(target: Element | null | undefined) {
    const row = target?.closest<HTMLElement>('[data-tv-horizontal]');
    if (!target || !row || row.scrollWidth <= row.clientWidth) return;
    const box = row.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    // The focus scale grows the card around its centre while it animates;
    // the layout width keeps the result the same before and after.
    const width = (target as HTMLElement).offsetWidth || rect.width;
    const centre = rect.left + rect.width / 2;
    const left = centre - width / 2 - EDGE;
    const right = centre + width / 2 + EDGE;
    const viewLeft = box.left + row.clientLeft;
    const viewRight = viewLeft + row.clientWidth;
    if (right - left > viewRight - viewLeft || left < viewLeft)
        row.scrollLeft -= viewLeft - left;
    else if (right > viewRight) row.scrollLeft += right - viewRight;
}

/** Shows a newly focused element: its rail sideways, then the page. */
export function reveal(target: Element | null | undefined) {
    if (!target) return;
    revealInRow(target);
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
