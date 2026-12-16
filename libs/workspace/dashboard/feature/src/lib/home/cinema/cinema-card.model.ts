/** One poster on a Mimet start-screen row. */
export interface CinemaCard {
    /** Unique within its row. */
    readonly id: string;
    readonly title: string;
    readonly imageUrl: string | null;
    /** Short line under the title on hover: year, rating, type. */
    readonly meta: string | null;
    /** TMDB-style score ("7.9"), shown highlighted on hover. */
    readonly rating: string | null;
    /** 0-100: watched share, drawn as a bar under the poster. */
    readonly progress: number | null;
    /** Opens the title (details page). */
    readonly link: string[];
    readonly state?: Record<string, unknown>;
    readonly queryParams?: Record<string, string>;
    /** The round play button; defaults to the card link. */
    readonly playLink?: string[];
    readonly playState?: Record<string, unknown>;
    /** Corner label on the poster, e.g. "New episode". */
    readonly badge?: string | null;
}

export interface CinemaCardTarget {
    readonly link: string[];
    readonly state?: Record<string, unknown>;
    readonly queryParams?: Record<string, string>;
}

/** Title-derived hue for the poster placeholder, so rows never look empty. */
export function cinemaCardHue(title: string): number {
    let hash = 0;
    for (let index = 0; index < title.length; index++) {
        hash = (hash * 31 + title.charCodeAt(index)) | 0;
    }
    return Math.abs(hash) % 360;
}

export function cinemaCardInitials(title: string): string {
    return title
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => word.charAt(0).toUpperCase())
        .join('');
}
