import {
    computed,
    DestroyRef,
    inject,
    signal,
    type Signal,
} from '@angular/core';
import {
    addWish,
    hasWish,
    markWishesChecked,
    notifyMimetListsChanged,
    onMimetListsChanged,
    readWishes,
    removeWish,
    type Wish,
} from '@iptvnator/shared/interfaces';

/** Mimet "Gelince haber ver": whether a wish is on the list, and its switch. */
export function injectWishToggle(wish: Signal<Wish | null>) {
    const list = signal(readWishes(localStorage));
    const off = onMimetListsChanged((name) => {
        if (name === 'wishes') list.set(readWishes(localStorage));
    });
    inject(DestroyRef).onDestroy(off);
    const awaited = computed(() => hasWish(list(), wish()?.key ?? ''));
    return {
        awaited,
        toggle(): void {
            const current = wish();
            if (!current) return;
            if (awaited()) removeWish(localStorage, current.key);
            // Look again soon: the source may already have it.
            else if (addWish(localStorage, current))
                markWishesChecked(localStorage, 0);
            notifyMimetListsChanged('wishes');
        },
    };
}
