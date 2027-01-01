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
    // Home's header belongs to the top of the page: whole, not half a face.
    const page = target.closest<HTMLElement>('main');
    if (page && target.closest('.hero')) {
        page.scrollTop = 0;
        return;
    }
    if ('scrollBehavior' in document.documentElement.style)
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    else revealNearest(target);
}

/**
 * `block: 'nearest'` for engines without scroll options. Chromium 53 reads
 * the options as `true` and put every focused element at the top edge.
 */
export function revealNearest(target: Element) {
    for (
        let box = target.parentElement;
        box && box !== document.body;
        box = box.parentElement
    ) {
        if (box.scrollHeight <= box.clientHeight) continue;
        const overflow = getComputedStyle(box).overflowY;
        if (overflow !== 'auto' && overflow !== 'scroll') continue;
        const view = box.getBoundingClientRect();
        const rect = target.getBoundingClientRect();
        const top = view.top + box.clientTop;
        const above = rect.top - top;
        const below = rect.bottom - (top + box.clientHeight);
        if (above < 0 || rect.height > box.clientHeight) box.scrollTop += above;
        else if (below > 0) box.scrollTop += below;
    }
}
