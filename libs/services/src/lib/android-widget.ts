import { postToAndroid } from './android-downloads';

/**
 * Mimet: the phone's home screen widget. The start screen hands over what to
 * draw; the page behind each entry, with the router state it needs, stays
 * here and is looked up when the widget is tapped.
 */
export interface AndroidWidgetEntry {
    readonly id: string;
    readonly title: string;
    readonly detail?: string;
    readonly image?: string;
    /** 0-100 */
    readonly progress?: number;
    readonly link: readonly string[];
    readonly state?: Record<string, unknown>;
}

export interface AndroidWidgetPage {
    readonly link: string[];
    readonly state?: Record<string, unknown>;
}

export const ANDROID_WIDGET_PAGE = '/workspace/widget';
export const WIDGET_RESUME_ITEMS = 2;
export const WIDGET_CHANNELS = 4;
const STORE_KEY = 'mimet:android-widget';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const shown = (entry: AndroidWidgetEntry) => ({
    title: entry.title.slice(0, 120),
    detail: entry.detail?.slice(0, 120) ?? '',
    image: /^https?:\/\//i.test(entry.image ?? '') ? entry.image : '',
    progress: Math.round(entry.progress ?? 0),
    open: `${ANDROID_WIDGET_PAGE}?id=${encodeURIComponent(entry.id)}`,
});

/** Only for the page of the Android app (isAndroidApp). */
export function sendAndroidWidget(
    store: Store,
    resume: readonly AndroidWidgetEntry[],
    channels: readonly AndroidWidgetEntry[]
): void {
    const first = resume.slice(0, WIDGET_RESUME_ITEMS);
    const live = channels.slice(0, WIDGET_CHANNELS);
    const pages: Record<string, AndroidWidgetPage> = {};
    for (const { id, link, state } of [...first, ...live])
        pages[id] = { link: [...link], state };
    try {
        store.setItem(STORE_KEY, JSON.stringify(pages));
    } catch {
        // Without its pages the widget would open nothing: keep the old one.
        return;
    }
    postToAndroid('widget', {
        resume: first.map(shown),
        channels: live.map(shown),
    });
}

/** The page behind a widget address; null for any other address. */
export function androidWidgetPage(
    store: Store,
    address: string
): AndroidWidgetPage | null {
    const url = new URL(address, 'http://app');
    if (url.pathname !== ANDROID_WIDGET_PAGE) return null;
    try {
        const pages = JSON.parse(store.getItem(STORE_KEY) ?? '{}');
        const page = pages[url.searchParams.get('id') ?? ''];
        if (Array.isArray(page?.link)) return page;
    } catch {
        // The start screen below.
    }
    return { link: ['/workspace'] };
}
