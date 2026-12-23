export type CatalogSort = 'recent' | 'title' | 'provider' | 'rating';
export type CatalogSortPreferences = Record<'movie' | 'series', CatalogSort>;
export function normalizeCatalogSort(value: unknown): CatalogSort {
    return value === 'title' || value === 'provider' || value === 'rating'
        ? value
        : 'recent';
}
const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});
/** Explicit ordinal tie-break: Chromium 68 does not guarantee stable Array.sort. */
/** The provider's own score out of ten; 0 when it gives none. */
export function providerRating(raw: Record<string, unknown>): number {
    const value = Number(raw['rating']);
    return value > 0 && value <= 10 ? value : 0;
}
export function sortCatalog<
    T extends { title: string; addedAt?: number; rating?: number },
>(items: T[], sort: CatalogSort): T[] {
    if (sort === 'provider') return items;
    return items
        .map((item, index) => ({ item, index }))
        .sort((a, b) => {
            const order =
                sort === 'title'
                    ? collator.compare(a.item.title, b.item.title)
                    : sort === 'rating'
                      ? (b.item.rating || 0) - (a.item.rating || 0) ||
                        (b.item.addedAt || 0) - (a.item.addedAt || 0)
                      : (b.item.addedAt || 0) - (a.item.addedAt || 0);
            return order || a.index - b.index;
        })
        .map(({ item }) => item);
}
