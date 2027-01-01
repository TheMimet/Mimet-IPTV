import { canStop, stoppableFetch, type StopSignal } from './legacy-fetch';
import { installLegacyRegExp } from './legacy-regexp';

/**
 * Runtime gaps of Chromium 53 (LG webOS 4.x, 2018–2019 TVs). Imported before
 * anything else; each shim installs only where the engine lacks the feature,
 * so newer TVs and browsers run unchanged.
 */
type Loose = Record<string, unknown>;
const define = (target: object, name: string, value: unknown) => {
    if (!(name in target))
        Object.defineProperty(target, name, {
            value,
            configurable: true,
            writable: true,
        });
};

define(Object, 'entries', (value: Loose) =>
    Object.keys(value).map((key) => [key, value[key]])
);
define(Object, 'values', (value: Loose) =>
    Object.keys(value).map((key) => value[key])
);
define(Object, 'getOwnPropertyDescriptors', (value: object) => {
    const result: Record<string, PropertyDescriptor> = {};
    Reflect.ownKeys(value).forEach((key) => {
        result[key as string] = Object.getOwnPropertyDescriptor(value, key)!;
    });
    return result;
});

function pad(
    this: string,
    length: number,
    filler: string | undefined,
    start: boolean
) {
    const text = String(this);
    const fill = filler === undefined ? ' ' : String(filler);
    if (text.length >= length || !fill) return text;
    let padding = '';
    while (padding.length < length - text.length) padding += fill;
    padding = padding.slice(0, length - text.length);
    return start ? padding + text : text + padding;
}
define(
    String.prototype,
    'padStart',
    function (this: string, length: number, filler?: string) {
        return pad.call(this, length, filler, true);
    }
);
define(
    String.prototype,
    'padEnd',
    function (this: string, length: number, filler?: string) {
        return pad.call(this, length, filler, false);
    }
);

define(Promise.prototype, 'finally', function <
    T,
>(this: Promise<T>, callback: () => unknown) {
    return this.then(
        (value) => Promise.resolve(callback()).then(() => value),
        (reason) =>
            Promise.resolve(callback()).then(() => {
                throw reason;
            })
    );
});

if (typeof Node !== 'undefined')
    if (!('isConnected' in Node.prototype))
        Object.defineProperty(Node.prototype, 'isConnected', {
            configurable: true,
            get(this: Node) {
                return (
                    this.ownerDocument || document
                ).documentElement.contains(this);
            },
        });

// Element.scrollTo arrived in Chromium 61. Without it a new sort order was
// saved, then reported as "not saved" on the owner's TV.
if (typeof Element !== 'undefined')
    define(
        Element.prototype,
        'scrollTo',
        function (this: Element, x: number | ScrollToOptions, y?: number) {
            const to = typeof x === 'object' ? x : { left: x, top: y };
            if (to.left !== undefined) this.scrollLeft = to.left;
            if (to.top !== undefined) this.scrollTop = to.top;
        }
    );

/** Chromium 53 reads an options object as `true` (align to top). */
if (
    typeof document !== 'undefined' &&
    !('scrollBehavior' in document.documentElement.style)
) {
    const proto = Element.prototype as Element & {
        scrollIntoViewIfNeeded?: (center?: boolean) => void;
    };
    const native = proto.scrollIntoView;
    proto.scrollIntoView = function (
        this: Element & { scrollIntoViewIfNeeded?: (center?: boolean) => void },
        options?: boolean | ScrollIntoViewOptions
    ) {
        if (options && typeof options === 'object') {
            const block = options.block;
            if (
                (block === 'nearest' || block === 'center' || !block) &&
                this.scrollIntoViewIfNeeded
            )
                return this.scrollIntoViewIfNeeded(block === 'center');
            return native.call(this, block !== 'end');
        }
        return native.call(this, options as boolean);
    };
}

interface Listener {
    (event: Event): void;
}

/** AbortController arrived in Chromium 66; its fetch cannot be stopped. */
class LegacyAbortSignal {
    aborted = false;
    reason: unknown = undefined;
    onabort: ((event: Event) => void) | null = null;
    private listeners: Array<{ listener: Listener; once: boolean }> = [];
    addEventListener(
        type: string,
        listener: Listener,
        options?: boolean | AddEventListenerOptions
    ) {
        if (type !== 'abort' || !listener) return;
        if (this.listeners.some((entry) => entry.listener === listener)) return;
        this.listeners.push({
            listener,
            once: !!(options && typeof options === 'object' && options.once),
        });
    }
    removeEventListener(type: string, listener: Listener) {
        if (type !== 'abort') return;
        this.listeners = this.listeners.filter(
            (entry) => entry.listener !== listener
        );
    }
    throwIfAborted() {
        if (this.aborted) throw this.reason;
    }
    dispatchEvent(event: Event) {
        if (this.onabort) this.onabort.call(this, event);
        const listeners = this.listeners;
        this.listeners = listeners.filter((entry) => !entry.once);
        listeners.forEach((entry) => entry.listener.call(this, event));
        return true;
    }
}

class LegacyAbortController {
    readonly signal = new LegacyAbortSignal();
    abort(reason?: unknown) {
        if (this.signal.aborted) return;
        this.signal.aborted = true;
        this.signal.reason =
            reason === undefined
                ? new DOMException(
                      'signal is aborted without reason',
                      'AbortError'
                  )
                : reason;
        let event: Event;
        try {
            event = new Event('abort');
        } catch {
            event = document.createEvent('Event');
            event.initEvent('abort', false, false);
        }
        this.signal.dispatchEvent(event);
    }
}

const scope = (typeof window !== 'undefined'
    ? window
    : self) as unknown as Loose & {
    RegExp: RegExpConstructor;
};
if (typeof scope.AbortController !== 'function') {
    scope.AbortController = LegacyAbortController;
    scope.AbortSignal = LegacyAbortSignal;
    // fetch and other platform APIs reject a signal they do not know.
    const nativeFetch = scope.fetch as typeof fetch | undefined;
    if (nativeFetch)
        scope.fetch = function (input: RequestInfo, init?: RequestInit) {
            if (!init || !init.signal)
                return nativeFetch.call(scope, input, init);
            const signal = init.signal as unknown as LegacyAbortSignal;
            if (signal.aborted) return Promise.reject(signal.reason);
            if (canStop(input, init as { redirect?: string }))
                return stoppableFetch(
                    input as string,
                    init as Parameters<typeof stoppableFetch>[1],
                    signal as unknown as StopSignal
                );
            const rest = Object.assign({}, init);
            delete rest.signal;
            return new Promise<Response>((resolve, reject) => {
                const abort = () => reject(signal.reason);
                signal.addEventListener('abort', abort, { once: true });
                nativeFetch.call(scope, input, rest).then(
                    (response) => {
                        signal.removeEventListener('abort', abort);
                        resolve(response);
                    },
                    (error) => {
                        signal.removeEventListener('abort', abort);
                        reject(error);
                    }
                );
            });
        } as typeof fetch;
}

installLegacyRegExp(scope);
