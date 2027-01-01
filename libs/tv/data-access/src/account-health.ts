import { resolveXtreamPortalExpiration } from '@iptvnator/shared/interfaces';
import { XtreamAccountError } from '@iptvnator/portal/xtream/client';
import type { Source } from '@iptvnator/tv/util';
import type { ProviderGateway } from './gateway';
import { tvLog } from './tv-log';

/**
 * Mimet source health: what the Xtream panel said about the account the
 * last time the TV connected (expiry date, connections), kept per source.
 */
export interface AccountFacts {
    /** When the subscription ends (ms), null for no end date. */
    expires: number | null;
    /** The panel refused the account as expired. */
    expired?: boolean;
    maxConnections?: number;
    activeConnections?: number;
    checkedAt: number;
}

const key = (sourceId: string) => `mimet:account:${sourceId}`;

function count(value: unknown): number | undefined {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 && value !== '' && value !== null
        ? n
        : undefined;
}

function save(sourceId: string, facts: AccountFacts) {
    try {
        localStorage.setItem(key(sourceId), JSON.stringify(facts));
    } catch {
        // A full TV shows no expiry warning; nothing else depends on it.
    }
}

/** Keeps the account part of a get_account_info answer. */
export function saveAccountFacts(sourceId: string, answer: unknown) {
    const info = (answer as { user_info?: Record<string, unknown> } | null)
        ?.user_info;
    if (!info) return;
    const seconds = resolveXtreamPortalExpiration(
        answer as Parameters<typeof resolveXtreamPortalExpiration>[0]
    );
    save(sourceId, {
        expires: seconds ? seconds * 1000 : null,
        maxConnections: count(info['max_connections']),
        activeConnections: count(info['active_cons']),
        checkedAt: Date.now(),
    });
}

/** The panel answered "expired": keep the date it had, if any. */
export function markAccountExpired(sourceId: string) {
    const known = accountFacts(sourceId);
    save(sourceId, {
        expires: known?.expires ?? null,
        expired: true,
        checkedAt: Date.now(),
    });
}

export function accountFacts(sourceId: string): AccountFacts | undefined {
    try {
        const value = JSON.parse(localStorage.getItem(key(sourceId)) ?? 'null');
        return value && typeof value.checkedAt === 'number' ? value : undefined;
    } catch {
        return undefined;
    }
}

/** Reads the account, keeping its facts; an expired account is noted too. */
export async function readAccount(
    sourceId: string,
    read: () => Promise<unknown>
) {
    try {
        saveAccountFacts(sourceId, await read());
    } catch (error) {
        if (error instanceof XtreamAccountError && error.reason === 'expired')
            markAccountExpired(sourceId);
        throw error;
    }
}

/**
 * Mimet: how long the TV waits for the account answer before it opens the
 * lists anyway. On 2026-12-18 the owner's panel left get_account_info
 * unanswered (504 after 35 s); the client then tried two more account
 * actions, and the TV showed "could not connect" after 119 s, while the
 * same account streamed fine on the phone.
 */
export const ACCOUNT_WAIT_MS = 10_000;
/**
 * The wait for an account that was fine the last time the TV connected.
 * Longer than one quick retry (retry-gateway), so a provider that is down
 * has shown its first error by then.
 */
export const KNOWN_ACCOUNT_WAIT_MS = 3_000;

const failedAt: Record<string, number> = {};

/** Passes a provider request on, noting when it failed. */
export function noteFailures<T>(sourceId: string, request: Promise<T>) {
    request.catch(() => (failedAt[sourceId] = Date.now()));
    return request;
}

/** The source's Xtream requests, their failures noted. */
export const noted =
    (source: Source, transport: ProviderGateway) =>
    (params: Record<string, string | number>, signal: AbortSignal) =>
        noteFailures(
            source.id,
            transport.request(source, 'xtream', params, signal)
        );

/**
 * How long to wait for this source's account answer. The lists and streams
 * need nothing from it, so a known, unexpired account only gets a moment.
 */
export function accountWait(sourceId: string, now = Date.now()): number {
    const known = accountFacts(sourceId);
    return known &&
        !known.expired &&
        (known.expires === null || known.expires > now)
        ? KNOWN_ACCOUNT_WAIT_MS
        : ACCOUNT_WAIT_MS;
}

/**
 * Reads the account like {@link readAccount}, but an answer that does not
 * come within `waitMs` no longer holds the app: connecting goes on and the
 * check finishes in the background, keeping its facts (or "expired") for
 * the source health banner. A refusal that arrives in time still fails the
 * connection, so a wrong password is reported at once.
 */
export function checkAccount(
    sourceId: string,
    read: () => Promise<unknown>,
    waitMs = accountWait(sourceId),
    onLate: (error?: unknown) => void = logLate
): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        let settled = false;
        const started = Date.now();
        const giveUp = () => {
            settled = true;
            onLate();
            resolve();
        };
        let timer = setTimeout(() => {
            // Errors, not silence: the provider is down, and the viewer is
            // told so once the remaining attempts have failed too.
            if (waitMs < ACCOUNT_WAIT_MS && failedAt[sourceId] >= started)
                timer = setTimeout(giveUp, ACCOUNT_WAIT_MS - waitMs);
            else giveUp();
        }, waitMs);
        readAccount(sourceId, read).then(
            () => {
                clearTimeout(timer);
                if (!settled) resolve();
                settled = true;
            },
            (error: unknown) => {
                clearTimeout(timer);
                if (!settled) reject(error);
                else onLate(error);
                settled = true;
            }
        );
    });
}

function logLate(error?: unknown) {
    tvLog().warn(
        'source',
        error
            ? `Account check failed later: ${error instanceof Error ? error.message : 'error'}`
            : 'Account check is slow; opening the lists without waiting'
    );
}

/** Connections in use now; null when the panel does not say. */
export async function accountUsage(
    sourceId: string,
    client: { account(signal: AbortSignal): Promise<unknown> }
) {
    await readAccount(sourceId, () =>
        client.account(new AbortController().signal)
    );
    const facts = accountFacts(sourceId);
    return facts && facts.activeConnections !== undefined
        ? { active: facts.activeConnections, max: facts.maxConnections || 1 }
        : null;
}
