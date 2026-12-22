import {
    isHiddenCategory,
    type HiddenContent,
} from '@iptvnator/shared/interfaces';
import type { Kind, Media, ProviderClient } from '@iptvnator/tv/util';
import { isAdultName, titleKey, type HomeRow } from './home-rows';

const ROW_SIZE = 12;
const MIN_ROW = 3;

/**
 * Mimet: the titles the provider added last, one Home row of films and one
 * of series. Read from the lists the TV already has, newest first, so only
 * the first titles are looked at and nothing is downloaded for them.
 */
export async function newestRows(
    client: ProviderClient,
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<HomeRow[]> {
    const rows: HomeRow[] = [];
    const kinds: [Kind, string][] = [
        ['movie', 'Yeni eklenen filmler'],
        ['series', 'Yeni eklenen diziler'],
    ];
    for (const [kind, title] of kinds) {
        const items = await newest(client, kind, hidden, signal).catch(
            () => [] as Media[]
        );
        if (signal.aborted) break;
        if (items.length >= MIN_ROW)
            rows.push({ id: `newest:${kind}`, title, items });
    }
    return rows;
}

async function newest(
    client: ProviderClient,
    kind: Kind,
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<Media[]> {
    const items: Media[] = [];
    const seen: Record<string, true> = {};
    const adult: Record<string, true> = {};
    const take = (item: Media) => {
        // The same film often arrives in several qualities.
        const key = titleKey(item.title);
        const category = item.category ?? '';
        if (
            !key ||
            seen[key] ||
            adult[category] ||
            (category && isHiddenCategory(hidden, kind, category)) ||
            isAdultName(item.title)
        )
            return;
        seen[key] = true;
        items.push(item);
    };
    if (client.listReady?.(kind) === false && client.eachTitle) {
        const categories = await client.categoryList?.(kind, signal);
        categories?.forEach((category) => {
            if (isAdultName(category.name)) adult[category.id] = true;
        });
        // The kept lines are in order of arrival, newest first.
        await client.eachTitle(kind, signal, (_title, _year, media) => {
            take(media());
            return items.length < ROW_SIZE;
        });
        return items;
    }
    const page = await client.catalog(kind, '', 0, '', signal, 'recent');
    page.categories.forEach((category) => {
        if (isAdultName(category.name)) adult[category.id] = true;
    });
    page.items.forEach((item) => {
        if (items.length < ROW_SIZE) take(item);
    });
    return items;
}
