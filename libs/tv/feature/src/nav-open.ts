const watched = new WeakSet<HTMLElement>();

/**
 * Netflix-style side menu: icons only, widened while it holds focus. webOS 4
 * (Chromium 53) has no :focus-within, so a class follows focus instead. The
 * class changes on the element itself: no render, nothing for Preact to do.
 *
 * A click with the Magic Remote leaves the focus in the menu, and the wide
 * menu covers the first posters. So it also narrows when the pointer moves
 * onto the page, and widens again with the arrow keys.
 */
export function openWhileFocused(element: HTMLElement | null) {
    if (!element || watched.has(element)) return;
    watched.add(element);
    const show = (open: boolean) =>
        open
            ? element.classList.add('nav-open')
            : element.classList.remove('nav-open');
    element.addEventListener('focusin', () => show(true));
    element.addEventListener('focusout', (event) => {
        const next = (event as FocusEvent).relatedTarget as Node | null;
        if (!next || !element.contains(next)) show(false);
    });
    const focused = () => element.contains(document.activeElement);
    let at = '';
    document.addEventListener('mousemove', (event) => {
        // Chromium repeats the last position after a layout change: the
        // pointer has not moved then, and a hidden one never does.
        const now = `${event.clientX},${event.clientY}`;
        if (now === at) return;
        at = now;
        if (focused()) show(element.contains(event.target as Node));
    });
    document.addEventListener(
        'keydown',
        () => {
            if (focused()) show(true);
        },
        true
    );
}
