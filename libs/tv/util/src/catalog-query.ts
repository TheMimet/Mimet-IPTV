import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';

/** Keep literal partial searches and admit equivalent punctuation/diacritics. */
/**
 * Lower-cased "KAPICI" reads "kapici", so a typed or spoken "kapıcı" never
 * met it: both sides of a title search use the plain i.
 */
export const undotted = (lower: string) => lower.replace(/ı/g, 'i');

export function catalogTitleMatcher(query: string): (title: string) => boolean {
    const literal = undotted(query.toLowerCase());
    const normalized = undotted(normalizeTitleKeys(query).exact);
    return (title) =>
        undotted(title.toLowerCase()).includes(literal) ||
        (!!normalized &&
            undotted(normalizeTitleKeys(title).exact).includes(normalized));
}
