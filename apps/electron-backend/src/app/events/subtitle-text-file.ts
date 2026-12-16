import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Mimet: subtitle text found online (OpenSubtitles) becomes a temp file,
 * since mpv's `sub-add` loads files. The name is reduced to safe characters
 * and the type follows the content (WebVTT or SRT).
 */
export function writeSubtitleText(text: unknown, name: unknown): string {
    if (typeof text !== 'string' || !text.trim())
        throw new Error('The subtitle is empty.');
    if (Buffer.byteLength(text, 'utf8') > MAX_BYTES)
        throw new Error('The subtitle is too large.');
    const base =
        (typeof name === 'string' ? name : '')
            .replace(/\.(srt|vtt)$/i, '')
            .replace(/[^\w.-]+/g, '_')
            .slice(0, 80) || 'subtitle';
    const extension = /^\uFEFF?WEBVTT/.test(text) ? 'vtt' : 'srt';
    const folder = join(tmpdir(), 'mimet-subtitles');
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${base}-${Date.now()}.${extension}`);
    writeFileSync(file, text, 'utf8');
    return file;
}
