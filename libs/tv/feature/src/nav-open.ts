const watched = new WeakSet<HTMLElement>();

/**
 * Netflix-style side menu: icons only, widened while it holds focus. webOS 4
 * (Chromium 53) has no :focus-within, so a class follows focus instead. The
 * class changes on the element itself: no render, nothing for Preact to do.
 */
export function openWhileFocused(element: HTMLElement | null) {
    if (!element || watched.has(element)) return;
    watched.add(element);
    element.addEventListener('focusin', () =>
        element.classList.add('nav-open')
    );
    element.addEventListener('focusout', (event) => {
        const next = (event as FocusEvent).relatedTarget as Node | null;
        if (!next || !element.contains(next))
            element.classList.remove('nav-open');
    });
}
