import type { ViewTransitionInfo } from '@angular/router';
import { onRouteViewTransition } from './route-transitions';

function snapshot(...paths: string[]) {
    let child: unknown = null;
    for (const path of [...paths].reverse()) {
        child = { url: [{ path }], firstChild: child };
    }
    return child;
}

function info(from: string[], to: string[]) {
    const skipTransition = jest.fn();
    return {
        info: {
            from: snapshot(...from),
            to: snapshot(...to),
            transition: { skipTransition },
        } as unknown as ViewTransitionInfo,
        skipTransition,
    };
}

describe('onRouteViewTransition', () => {
    it('crossfades a change of page', () => {
        const { info: transition, skipTransition } = info(
            ['workspace', 'home'],
            ['workspace', 'xtreams', 'source', 'vod']
        );
        onRouteViewTransition(transition);
        expect(skipTransition).not.toHaveBeenCalled();
    });

    it('stays instant when only query or state changes on the same page', () => {
        const { info: transition, skipTransition } = info(
            ['workspace', 'search'],
            ['workspace', 'search']
        );
        onRouteViewTransition(transition);
        expect(skipTransition).toHaveBeenCalled();
    });
});
