/**
 * Mimet-IPTV subtitle styling for the embedded MPV player. The values are
 * stored as ordinary MPV option lines inside `embeddedMpvExtraOptions`, so
 * the existing settings persistence and session wiring carry them.
 */
export interface SubtitleStyle {
    /** `#RRGGBB` */
    color: string;
    /** MPV `sub-font-size` (scaled to a 720p window). */
    size: number;
    /** MPV `sub-pos`: 100 is the bottom edge, smaller moves it up. */
    position: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
    color: '#FFFFFF',
    size: 38,
    position: 100,
};

const STYLE_KEYS = ['sub-color', 'sub-font-size', 'sub-pos'] as const;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Math.round(value)));
}

function lineKey(line: string): string {
    const index = line.indexOf('=');
    return (index === -1 ? line : line.slice(0, index)).trim().toLowerCase();
}

export function readSubtitleStyle(options: string | null | undefined): SubtitleStyle {
    const style = { ...DEFAULT_SUBTITLE_STYLE };
    for (const raw of (options ?? '').split(/\r?\n/)) {
        const key = lineKey(raw);
        const value = raw.slice(raw.indexOf('=') + 1).trim();
        if (key === 'sub-color' && /^#[0-9a-f]{6}$/i.test(value)) {
            style.color = value.toUpperCase();
        } else if (key === 'sub-font-size' && Number.isFinite(Number(value))) {
            style.size = clamp(Number(value), 10, 120);
        } else if (key === 'sub-pos' && Number.isFinite(Number(value))) {
            style.position = clamp(Number(value), 0, 150);
        }
    }
    return style;
}

/** Replaces the style lines; default values are left out (size: unless set before). */
export function writeSubtitleStyle(
    options: string | null | undefined,
    style: SubtitleStyle
): string {
    const kept = (options ?? '')
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '')
        .filter(
            (line) =>
                !(STYLE_KEYS as readonly string[]).includes(lineKey(line))
        );
    const color = /^#[0-9a-f]{6}$/i.test(style.color)
        ? style.color.toUpperCase()
        : DEFAULT_SUBTITLE_STYLE.color;
    const size = clamp(style.size, 10, 120);
    const position = clamp(style.position, 0, 150);
    if (color !== DEFAULT_SUBTITLE_STYLE.color) kept.push(`sub-color=${color}`);
    // Mimet: a size picked once stays written, even the default one, so a
    // change back to normal also reaches the other devices (watch sync).
    const hadSize = (options ?? '')
        .split(/\r?\n/)
        .some((line) => lineKey(line) === 'sub-font-size');
    if (size !== DEFAULT_SUBTITLE_STYLE.size || hadSize)
        kept.push(`sub-font-size=${size}`);
    if (position !== DEFAULT_SUBTITLE_STYLE.position) {
        kept.push(`sub-pos=${position}`);
    }
    return kept.join('\n');
}
