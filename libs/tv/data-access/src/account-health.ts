import { resolveXtreamPortalExpiration } from '@iptvnator/shared/interfaces';
import { XtreamAccountError } from '@iptvnator/portal/xtream/client';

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
export async function checkAccount(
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
