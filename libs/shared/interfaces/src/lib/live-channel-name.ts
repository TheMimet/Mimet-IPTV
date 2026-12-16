const QUALITY =
    /\b(u?hd|fhd|sd|4k|8k|uhd|hevc|h\.?26[45]|\d{3,4}p|\d{2}fps|raw|yedek|backup|alt|vip|orijinal|original)\b/g;
const FOLD: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    i̇: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
};

/**
 * A channel name without country prefix, quality tags and punctuation,
 * so "TR: Kanal 7 HD" and "Kanal 7 FHD" match. Timeshift (+1) stays.
 */
export function channelBaseName(title: string) {
    return title
        .toLowerCase()
        .replace(/[çğıöşü]|i̇/g, (c) => FOLD[c] ?? c)
        .replace(/^\s*[|[(]?\s*[a-z]{2,3}\s*[|\]):-]\s*/, '')
        .replace(/[[(][^\])]*[\])]/g, ' ')
        .replace(QUALITY, ' ')
        .replace(/[^a-z0-9+]+/g, ' ')
        .trim();
}
