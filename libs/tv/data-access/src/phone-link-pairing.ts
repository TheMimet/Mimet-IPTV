import {
    newPhoneLinkCode,
    phoneLinkKeys,
    PhoneLinkKeys,
    PHONE_LINK_TTL_MS,
    pollPhoneLink,
    publishPhoneLink,
    sourceFromMessages,
} from '@iptvnator/shared/interfaces';
import type { PairingSession, PairingState } from './pairing';

/**
 * Mimet: phone setup without a home server. The TV shows a code; the phone
 * page seals the source with it and drops it on the public relay. Same shape
 * as the home-server pairing so the TV screen can use either.
 */
interface LinkEntry {
    keys: PhoneLinkKeys;
    since: string;
    state: PairingState;
}
const links = new Map<string, LinkEntry>();

/** Relay rate limits allow about one request every 5 s per TV. */
export const PHONE_LINK_POLL_MS = 5000;

export function createLinkPairing(code = newPhoneLinkCode()): PairingSession {
    const expiresAt = Date.now() + PHONE_LINK_TTL_MS;
    links.clear();
    links.set(code, {
        keys: phoneLinkKeys(code),
        since: `${Math.ceil(PHONE_LINK_TTL_MS / 60000)}m`,
        state: { status: 'waiting', expiresAt },
    });
    return { id: code, tvToken: '', phoneToken: '', expiresAt };
}

export async function linkPairingState(
    session: PairingSession,
    relay?: string
): Promise<PairingState> {
    const entry = links.get(session.id);
    if (!entry) throw new Error('expired');
    if (entry.state.status !== 'waiting') return entry.state;
    const messages = await pollPhoneLink(entry.keys.topic, entry.since, relay);
    if (messages.length) entry.since = messages[messages.length - 1].id;
    const source = sourceFromMessages(entry.keys, messages);
    if (source)
        entry.state = {
            status: 'pending',
            expiresAt: entry.state.expiresAt,
            source: {
                provider: source.provider,
                name: source.name,
                url: source.url,
                ...(source.provider === 'xtream'
                    ? { username: source.username, password: source.password }
                    : {}),
            },
        };
    return entry.state;
}

export async function finishLinkPairing(
    session: PairingSession,
    outcome: 'saved' | 'rejected' | 'cancelled',
    relay?: string
): Promise<void> {
    const entry = links.get(session.id);
    links.delete(session.id);
    // The phone only waits for an answer once it has sent something.
    if (!entry || entry.state.status !== 'pending') return;
    await publishPhoneLink(entry.keys.ackTopic, outcome, relay);
}
