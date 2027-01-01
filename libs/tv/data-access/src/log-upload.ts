import { tvLog, type TvLog, type TvLogEntry } from './tv-log';

/**
 * Mimet: the TV sends its activity log to the owner's private GitHub
 * repository, so problems can be read without a photo of the screen. Set
 * once from the phone:
 *
 *   ares-launch -d tv com.mimet.iptv -p '{"logs":{"repo":"owner/name","token":"…"}}'
 *
 * The token stays on the TV and never appears in the log. Entries are
 * already scrubbed of addresses and credentials (tv-log) and are scrubbed
 * again here. Uploads are small, rare and never block the screen.
 */
const CONFIG_KEY = 'mimet:log-upload';
const SENT_KEY = 'mimet:log-upload-sent';
const FIRST_MS = 60_000;
const AFTER_PROBLEM_MS = 20_000;
const MIN_GAP_MS = 60_000;
/** After a failed upload, wait this long before the next try. */
const RETRY_MS = 10 * 60_000;
/** Only the newest entries go in one upload: building it must stay cheap. */
const MAX_ENTRIES = 150;
const STALL_CHECK_MS = 1000;
const STALL_REPORT_MS = 1500;

export interface LogUploadConfig {
    repo: string;
    token: string;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Reads {"logs":{"repo","token"}} from launch parameters. */
export function launchLogUpload(params: unknown): LogUploadConfig | null {
    let value = params;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return null;
        }
    }
    const logs = (value as Record<string, unknown> | null)?.['logs'] as
        Record<string, unknown> | undefined;
    if (!logs || typeof logs !== 'object') return null;
    const repo = String(logs['repo'] ?? '').trim();
    const token = String(logs['token'] ?? '').trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) return null;
    return { repo, token };
}

export function saveLogUpload(
    config: LogUploadConfig,
    store: Store = localStorage
) {
    store.setItem(CONFIG_KEY, JSON.stringify(config));
    tvLog().info('logs', `Log upload turned on for ${config.repo}`);
}

function savedConfig(store: Store): LogUploadConfig | null {
    try {
        return launchLogUpload({
            logs: JSON.parse(store.getItem(CONFIG_KEY) ?? 'null'),
        });
    } catch {
        return null;
    }
}

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
const stamp = (at: number) => {
    const d = new Date(at);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
        d.getHours()
    )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

export function logReport(entries: TvLogEntry[], version: string): string {
    const lines = entries.map(
        (e) => `${stamp(e.at)} ${e.level.toUpperCase()} [${e.area}] ${e.text}`
    );
    return `Mimet-IPTV TV ${version}\n${navigator.userAgent}\n\n${lines.join('\n')}\n`;
}

type Send = (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{ ok: boolean; status: number }>;

/** XMLHttpRequest with a timeout: the most dependable request on webOS 4. */
const xhrSend: Send = (url, init) =>
    new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open(init.method, url);
        Object.keys(init.headers).forEach((name) =>
            request.setRequestHeader(name, init.headers[name])
        );
        request.timeout = 20_000;
        request.onload = () =>
            resolve({
                ok: request.status >= 200 && request.status < 300,
                status: request.status,
            });
        request.onerror = () => reject(new Error('network'));
        request.ontimeout = () => reject(new Error('timed out'));
        request.send(init.body);
    });

/** What Diagnostics shows: off, waiting, sending, sent or the last failure. */
let status = 'Off';
export const logUploadStatus = () => status;
let sendNow: () => Promise<void> = async () => undefined;
/** Diagnostics › "Send log now". */
export const sendLogNow = () => sendNow();

/** UTF-8 safe base64 for Chromium 53. */
const base64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

/**
 * Watches the log and uploads new entries: once a minute after start, and
 * 20 s after a warning or error, at most once a minute. Also records any
 * moment the screen stops responding for 1.5 s or more.
 */
export function startLogUpload(
    version: string,
    log: TvLog = tvLog(),
    store: Store = localStorage,
    send: Send = xhrSend
) {
    watchStalls(log);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastUpload = 0;
    let busy = false;
    const schedule = (delay: number) => {
        if (!savedConfig(store)) return;
        if (status === 'Off') status = 'On · waiting';
        if (timer) return;
        const wait = Math.max(delay, lastUpload + MIN_GAP_MS - Date.now());
        timer = setTimeout(upload, wait);
    };
    const upload = async () => {
        timer = undefined;
        const config = savedConfig(store);
        if (!config) {
            status = 'Off';
            return;
        }
        if (busy) return;
        const since = Number(store.getItem(SENT_KEY) ?? 0) || 0;
        const fresh = log
            .list()
            .filter((e) => e.at > since && e.area !== 'logs')
            .slice(-MAX_ENTRIES);
        if (!fresh.length) {
            status = 'On · nothing new to send';
            return;
        }
        busy = true;
        status = 'Sending…';
        lastUpload = Date.now();
        const last = fresh[fresh.length - 1].at;
        const path = `tv/${stamp(last).slice(0, 10)}/${stamp(last)
            .slice(11)
            .replace(/:/g, '')}-${Math.random().toString(36).slice(2, 6)}.txt`;
        try {
            const response = await send(
                `https://api.github.com/repos/${config.repo}/contents/${path}`,
                {
                    method: 'PUT',
                    headers: {
                        Authorization: `token ${config.token}`,
                        Accept: 'application/vnd.github+json',
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        message: `TV log ${stamp(last)}`,
                        content: base64(logReport(fresh, version)),
                    }),
                }
            );
            if (response.ok) {
                store.setItem(SENT_KEY, String(last));
                status = `On · sent ${stamp(Date.now()).slice(11, 16)}`;
            } else {
                status = `Refused by GitHub (${response.status})`;
                lastUpload = Date.now() + RETRY_MS - MIN_GAP_MS;
                log.warn('logs', `Log upload refused (${response.status})`);
            }
        } catch (error) {
            const reason = error instanceof Error ? error.message : 'network';
            status = `Failed (${reason})`;
            lastUpload = Date.now() + RETRY_MS - MIN_GAP_MS;
            log.warn('logs', `Log upload failed (${reason})`);
        } finally {
            busy = false;
        }
    };
    log.watch(() => {
        const entries = log.list();
        const newest = entries[entries.length - 1];
        // Errors and messages on screen send soon. Stall notes wait for the
        // next upload: sending at once made the next stall (v0.27.7).
        if (
            newest &&
            newest.area !== 'logs' &&
            (newest.level === 'error' || newest.area === 'notice')
        )
            schedule(AFTER_PROBLEM_MS);
    });
    schedule(FIRST_MS);
    // Stalls and other notes still go out, every ten minutes at most.
    setInterval(() => schedule(0), RETRY_MS);
    sendNow = () => {
        clearTimeout(timer);
        timer = undefined;
        return upload();
    };
    return { uploadNow: upload, schedule };
}

/** A late one-second tick means the screen did not respond meanwhile. */
function watchStalls(log: TvLog) {
    let expected = Date.now() + STALL_CHECK_MS;
    // The TV stops a hidden app's timers: time spent away is no stall.
    if (typeof document !== 'undefined' && document.addEventListener)
        document.addEventListener('visibilitychange', () => {
            expected = Date.now() + STALL_CHECK_MS;
        });
    setInterval(() => {
        const now = Date.now();
        const late = now - expected;
        expected = now + STALL_CHECK_MS;
        if (
            late >= STALL_REPORT_MS &&
            !(typeof document !== 'undefined' && document.hidden)
        )
            log.warn(
                'app',
                `Screen did not respond for ${(late / 1000).toFixed(1)} s${screenName()}`
            );
    }, STALL_CHECK_MS);
}

/** ` (search)`: the screen shown, so a stall can be traced to it. */
function screenName() {
    if (typeof document === 'undefined') return '';
    const view = document.querySelector('main')?.getAttribute('data-view');
    const playing = document.querySelector('video') ? ', player open' : '';
    return view ? ` (${view}${playing})` : playing ? ' (player open)' : '';
}
