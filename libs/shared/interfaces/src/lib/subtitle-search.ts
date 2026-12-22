/**
 * Mimet subtitle search: finds subtitles on OpenSubtitles through the
 * project's own service (baglan.mimet.uk/api/subs), which keeps
 * the OpenSubtitles key off the devices. Used by the TV, PC and phone.
 * No DOM types here: web-backend compiles this lib without them.
 */
import { PHONE_LINK_PAGE } from './phone-link';

export const SUBTITLE_SEARCH_ENDPOINT = `${PHONE_LINK_PAGE}/api/subs`;

export interface SubtitleHost {
    localStorage?: { getItem(key: string): string | null };
}

/** localStorage `mimet:subs-endpoint` points tests at a local service. */
export function subtitleSearchEndpoint(host?: SubtitleHost): string {
    try {
        return (
            host?.localStorage?.getItem('mimet:subs-endpoint') ||
            SUBTITLE_SEARCH_ENDPOINT
        );
    } catch {
        return SUBTITLE_SEARCH_ENDPOINT;
    }
}

export interface SubtitleRequest {
    title: string;
    year?: string;
    /** Film or episode. */
    kind: 'movie' | 'episode';
    season?: number;
    episode?: number;
    tmdbId?: number;
    /** OpenSubtitles language codes, most wanted first. */
    languages?: string[];
}

export interface SubtitleResult {
    /** OpenSubtitles file id. */
    id: string;
    name: string;
    language: string;
    downloads: number;
    hearingImpaired: boolean;
    /** The file was made for this exact release (moviehash match). */
    trusted: boolean;
}

export interface SubtitleCue {
    start: number;
    end: number;
    text: string;
}

interface Reply {
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
    text(): Promise<string>;
}
export type SubtitleFetch = (url: string) => Promise<Reply>;

/** Thrown when the service has no OpenSubtitles key yet. */
export class SubtitleServiceError extends Error {
    constructor(readonly reason: 'not-configured' | 'quota' | 'failed') {
        super(
            reason === 'not-configured'
                ? 'Altyazı servisi henüz ayarlanmadı.'
                : reason === 'quota'
                  ? 'Bugünkü altyazı indirme hakkı doldu. Yarın tekrar deneyin.'
                  : 'Altyazı servisine ulaşılamadı.'
        );
        this.name = 'SubtitleServiceError';
    }
}

/**
 * The searchable name of an IPTV title: no "TR:" style prefix, no
 * bracketed tags, no year or quality words.
 */
export function subtitleTitle(title: string): string {
    return title
        .replace(/^\s*[|[(]?\s*[A-Za-z]{2,3}\s*[|\]):-]\s*/, '')
        .replace(/[[(][^\])]*[\])]/g, ' ')
        .replace(
            /\b(19|20)\d{2}\b|\b(4k|uhd|fhd|hd|sd|1080p|720p|2160p|hevc|x26[45]|altyaz[ıi]l[ıi]|dublaj|t[uü]rk[cç]e)\b/gi,
            ' '
        )
        .replace(/[._]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function subtitleSearchUrl(endpoint: string, request: SubtitleRequest) {
    const params: string[] = [];
    const add = (key: string, value: string | number | undefined) => {
        if (value !== undefined && value !== '')
            params.push(`${key}=${encodeURIComponent(String(value))}`);
    };
    add('q', subtitleTitle(request.title) || request.title.trim());
    add('type', request.kind);
    add('year', request.kind === 'movie' ? request.year : undefined);
    add('tmdb', request.tmdbId);
    add('season', request.season);
    add('episode', request.episode);
    add('lang', (request.languages ?? ['tr', 'en']).join(','));
    return `${endpoint}?${params.join('&')}`;
}

async function check(reply: Reply) {
    if (reply.ok) return reply;
    if (reply.status === 503) throw new SubtitleServiceError('not-configured');
    if (reply.status === 429) throw new SubtitleServiceError('quota');
    throw new SubtitleServiceError('failed');
}

export async function searchSubtitles(
    fetchFn: SubtitleFetch,
    endpoint: string,
    request: SubtitleRequest
): Promise<SubtitleResult[]> {
    const reply = await check(
        await fetchFn(subtitleSearchUrl(endpoint, request))
    );
    const body = (await reply.json()) as { items?: SubtitleResult[] };
    return Array.isArray(body?.items) ? body.items : [];
}

/** The subtitle file's text (SRT or WebVTT). */
export async function downloadSubtitle(
    fetchFn: SubtitleFetch,
    endpoint: string,
    id: string
): Promise<string> {
    const reply = await check(
        await fetchFn(`${endpoint}?file=${encodeURIComponent(id)}`)
    );
    return reply.text();
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/;

function seconds(value: string): number {
    const m = TIME.exec(value);
    if (!m) return NaN;
    return (
        Number(m[1] ?? 0) * 3600 +
        Number(m[2]) * 60 +
        Number(m[3]) +
        Number((m[4] + '00').slice(0, 3)) / 1000
    );
}

/** SRT or WebVTT text to cues, in seconds; tags other than <i>/<b> dropped. */
export function parseSubtitles(text: string): SubtitleCue[] {
    const cues: SubtitleCue[] = [];
    const blocks = text
        .replace(/^\uFEFF/, '')
        .replace(/\r/g, '')
        .split(/\n{2,}/);
    for (const block of blocks) {
        const lines = block.split('\n').filter((line) => line.trim() !== '');
        const at = lines.findIndex((line) => line.indexOf('-->') >= 0);
        if (at < 0) continue;
        const [from, to] = lines[at].split('-->');
        const start = seconds(from);
        const end = seconds(to);
        const body = lines
            .slice(at + 1)
            .join('\n')
            .replace(/\{\\[^}]*\}/g, '')
            .replace(/<(?!\/?[ib]>)[^>]*>/g, '')
            .trim();
        if (Number.isFinite(start) && end > start && body)
            cues.push({ start, end, text: body });
    }
    return cues;
}

/** Cues as WebVTT, `offset` seconds later (negative: earlier). */
export function cuesToVtt(cues: SubtitleCue[], offset = 0): string {
    const stamp = (value: number) => {
        const ms = Math.max(0, Math.round(value * 1000));
        const pad = (n: number, size = 2) => String(n).padStart(size, '0');
        return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
    };
    return `WEBVTT\n\n${cues
        .map(
            (cue) =>
                `${stamp(cue.start + offset)} --> ${stamp(cue.end + offset)}\n${cue.text}`
        )
        .join('\n\n')}\n`;
}
