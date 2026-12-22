import { buildXtreamGatewayRequest } from '@iptvnator/shared/interfaces/provider-gateway';
import { httpUrl, type Source } from '@iptvnator/tv/util';
import type { ProviderGateway } from './gateway';
import { tvLog } from './tv-log';

/**
 * Mimet: a whole list as one line per title (`id \t category \t name \t
 * extension \t artwork \t added \t archive \t archive days`), read away
 * from the screen. On the owner's TV the app parsing the 32,000 films froze
 * the screen for 18 s, and gathering 80 categories one by one took 31 s.
 *
 * The TV service makes the lines when it runs; on the owner's TV it never
 * starts, so a background worker of the app downloads and reads the list.
 */
/**
 * Runs inside the worker, as plain script text: a function's own source
 * would carry the bundler's helpers, which the worker does not have.
 */
export const WORKER_SOURCE = [
    'function clean(v) {',
    "  return v === undefined || v === null || typeof v === 'object' ? '' : String(v).replace(/[\\t\\n\\r]+/g, ' ').trim();",
    '}',
    'self.onmessage = function (event) {',
    '  var data = event.data;',
    "  self.fetch(data.url, { credentials: 'omit', cache: 'no-store' }).then(function (response) {",
    "    if (!response.ok) throw new Error('HTTP ' + response.status);",
    '    return response.text();',
    '  }).then(function (body) {',
    '    var value = JSON.parse(body.charCodeAt(0) === 0xfeff ? body.slice(1) : body);',
    "    var list = Array.isArray(value) ? value : value && typeof value === 'object' ? Object.keys(value).map(function (k) { return value[k]; }) : [];",
    '    var series = data.series;',
    '    var lines = [];',
    '    for (var i = 0; i < list.length; i++) {',
    '      var row = list[i];',
    "      if (!row || typeof row !== 'object') continue;",
    '      var id = clean(series ? row.series_id : row.stream_id);',
    '      var name = clean(row.name !== undefined && row.name !== null ? row.name : row.title);',
    '      if (!id || !name) continue;',
    '      var added = clean(series ? row.last_modified : row.added);',
    "      lines.push({ at: Number(added) || 0, n: lines.length, text: [id, clean(row.category_id), name, series ? '' : clean(row.container_extension), clean(series ? row.cover : row.stream_icon), added].concat(data.live ? [clean(row.tv_archive), clean(row.tv_archive_duration)] : []).join('\\t') });",
    '    }',
    // Newest first, as search results show them: sorting thousands of
    // results on the screen's thread stalled the owner's TV at every key.
    // Channels keep the provider's order.
    '    if (!data.live) lines.sort(function (a, b) { return b.at - a.at || a.n - b.n; });',
    "    self.postMessage({ text: lines.map(function (l) { return l.text; }).join('\\n') });",
    '  }).catch(function (error) {',
    "    self.postMessage({ error: error && error.name ? error.name : 'failed' });",
    '  });',
    '};',
].join('\n');
const ACTIONS = {
    vod: 'get_vod_streams',
    series: 'get_series',
    live: 'get_live_streams',
};
export type TitleType = keyof typeof ACTIONS;
/** A list taking longer than this is gathered by category instead. */
const WORKER_MS = 120000;

/** Lines from a background worker; undefined where workers cannot run or fail. */
export function workerTitleLines(
    url: string,
    type: TitleType,
    signal?: AbortSignal,
    timeoutMs = WORKER_MS
): Promise<string | undefined> {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined')
        return Promise.resolve(undefined);
    return new Promise((done) => {
        let worker: Worker;
        let address: string;
        try {
            address = URL.createObjectURL(
                new Blob([WORKER_SOURCE], { type: 'text/javascript' })
            );
            worker = new Worker(address);
        } catch (error) {
            tvLog().warn(
                'lists',
                `Background title reader could not start (${error instanceof Error ? error.name : 'error'})`
            );
            return done(undefined);
        }
        const finish = (text: string | undefined, problem?: string) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', stop);
            worker.terminate();
            URL.revokeObjectURL(address);
            if (problem)
                tvLog().warn(
                    'lists',
                    `Background title reader failed (${problem})`
                );
            done(text || undefined);
        };
        const stop = () => finish(undefined);
        signal?.addEventListener('abort', stop);
        const timer = setTimeout(
            () => finish(undefined, 'too slow'),
            timeoutMs
        );
        worker.onmessage = (event: MessageEvent) => {
            const reply = event.data as { text?: string; error?: string };
            finish(
                reply.text,
                reply.error ?? (reply.text ? undefined : 'no titles')
            );
        };
        worker.onerror = (event) => {
            event.preventDefault?.();
            finish(undefined, 'worker error');
        };
        worker.postMessage({
            url,
            series: type === 'series',
            live: type === 'live',
        });
    });
}

/** A whole list as title lines: the TV service, else a worker. */
export const titleLines =
    (
        source: Source,
        gateway: ProviderGateway,
        fromWorker: typeof workerTitleLines = workerTitleLines
    ) =>
    async (type: string, signal: AbortSignal) => {
        if (!(type in ACTIONS)) return undefined;
        const list = type as TitleType;
        const query = {
            username: source.username?.trim() ?? '',
            password: source.password?.trim() ?? '',
            action: ACTIONS[list],
        };
        try {
            // The TV service does not know channels: always read here.
            if (list !== 'live')
                return await gateway.request(source, 'titles', query, signal);
        } catch {
            // No TV service: the app reads the list itself, off the screen.
        }
        const request = buildXtreamGatewayRequest(
            httpUrl(source.endpoint ?? source.url),
            query
        );
        const url = new URL(request.url);
        Object.keys(request.params ?? {}).forEach((key) =>
            url.searchParams.set(key, String(request.params?.[key]))
        );
        return fromWorker(url.href, list, signal);
    };
