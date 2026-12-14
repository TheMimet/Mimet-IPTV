import type {
    ActivatedRouteSnapshot,
    ViewTransitionInfo,
} from '@angular/router';

/** Path of a router state's URL, without query parameters or fragment. */
function pathOf(info: ViewTransitionInfo, which: 'from' | 'to'): string {
    let route: ActivatedRouteSnapshot | null = info[which];
    const segments: string[] = [];
    while (route) {
        segments.push(...route.url.map((segment) => segment.path));
        route = route.firstChild ?? null;
    }
    return segments.join('/');
}

/**
 * Mimet-IPTV: pages crossfade like a streaming service. Only a change of
 * page animates; a query or filter change on the same page (search typing,
 * sorting) stays instant.
 */
export function onRouteViewTransition(info: ViewTransitionInfo): void {
    if (pathOf(info, 'from') === pathOf(info, 'to')) {
        info.transition.skipTransition();
    }
}
