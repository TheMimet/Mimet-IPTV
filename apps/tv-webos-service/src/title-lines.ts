/**
 * Mimet: a whole Xtream film or series list, reduced while it arrives to one
 * line per title: `id \t category \t name \t extension \t artwork \t added`.
 *
 * On the owner's TV the app could neither parse the 32,000-film list (the
 * screen froze for 18 s) nor keep it, so a search gathered 80 categories one
 * by one in 31 s. Here only one title is ever parsed at a time, so neither
 * the screen nor this service's memory carries the whole list.
 */
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;

type Title = Record<string, unknown>;

const field = (value: unknown) =>
    value === undefined || value === null || typeof value === 'object'
        ? ''
        : String(value)
              .replace(/[\t\n\r]+/g, ' ')
              .trim();

/** One line for a title, or undefined without an id or a name. */
export function titleLine(title: Title, series: boolean) {
    const id = field(series ? title['series_id'] : title['stream_id']);
    const name = field(title['name'] ?? title['title']);
    if (!id || !name) return undefined;
    return [
        id,
        field(title['category_id']),
        name,
        series ? '' : field(title['container_extension']),
        field(series ? title['cover'] : title['stream_icon']),
        field(series ? title['last_modified'] : title['added']),
    ].join('\t');
}

/**
 * Lines past this many characters are refused: about 70,000 titles, twice
 * the owner's films, still fit the service's small memory with their reply.
 */
export const MAX_TITLE_CHARS = 6 * 1024 * 1024;

/** Reads the titles of a JSON list (or keyed object) one at a time. */
export class TitleLines {
    readonly lines: string[] = [];
    /** More titles than {@link MAX_TITLE_CHARS} allows; the rest are ignored. */
    tooMany = false;
    private size = 0;
    private depth = 0;
    private quoted = false;
    private escaped = false;
    private held: Buffer[] = [];
    private capturing = false;
    constructor(
        private readonly series: boolean,
        private readonly max = MAX_TITLE_CHARS
    ) {}
    push(chunk: Buffer) {
        if (this.tooMany) return;
        let start = this.capturing ? 0 : -1;
        for (let i = 0; i < chunk.length; i++) {
            const byte = chunk[i];
            if (this.quoted) {
                if (this.escaped) this.escaped = false;
                else if (byte === BACKSLASH) this.escaped = true;
                else if (byte === QUOTE) this.quoted = false;
                continue;
            }
            if (byte === QUOTE) this.quoted = true;
            else if (byte === OPEN_OBJECT || byte === OPEN_ARRAY) {
                this.depth++;
                if (this.depth === 2 && byte === OPEN_OBJECT) {
                    this.capturing = true;
                    start = i;
                }
            } else if (byte === CLOSE_OBJECT || byte === CLOSE_ARRAY) {
                if (this.depth === 2 && this.capturing) {
                    this.held.push(chunk.slice(start, i + 1));
                    this.take(Buffer.concat(this.held));
                    this.held = [];
                    this.capturing = false;
                    start = -1;
                }
                this.depth--;
            }
        }
        if (this.capturing && start >= 0) this.held.push(chunk.slice(start));
    }
    private take(text: Buffer) {
        try {
            const line = titleLine(
                JSON.parse(text.toString('utf8')) as Title,
                this.series
            );
            if (!line) return;
            this.size += line.length + 1;
            if (this.size > this.max) {
                this.tooMany = true;
                this.lines.length = 0;
                this.held = [];
            } else this.lines.push(line);
        } catch {
            // A broken title is left out; the others still arrive.
        }
    }
    /** Every line, or undefined when the body held no list of titles. */
    text() {
        return this.lines.length ? this.lines.join('\n') : undefined;
    }
}
