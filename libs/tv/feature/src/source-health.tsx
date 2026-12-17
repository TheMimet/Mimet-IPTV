import { useState } from 'preact/hooks';
import { accountFacts, type AccountFacts } from '@iptvnator/tv/data-access';
import { deadChannels } from './use-live-health';
import type { TvModel } from './use-tv';

/** Warn this many days before the subscription ends. */
export const EXPIRY_WARNING_DAYS = 7;
/** This many channels failing within six hours points at the provider. */
export const DEAD_WARNING_COUNT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const DISMISS_KEY = 'mimet:health-dismissed';

export interface HealthWarning {
    kind: 'expired' | 'expiring' | 'dead';
    text: string;
}

const date = (value: number) =>
    new Date(value).toLocaleDateString('tr-TR', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });

/** Whole days left until `expires`, counting today's part as a day. */
export function daysLeft(expires: number, now: number) {
    return Math.ceil((expires - now) / DAY_MS);
}

/** What the source's account and channels say, as warnings. */
export function healthWarnings(
    facts: AccountFacts | undefined,
    deadCount: number,
    now: number
): HealthWarning[] {
    const out: HealthWarning[] = [];
    if (facts?.expired || (facts?.expires && facts.expires <= now))
        out.push({
            kind: 'expired',
            text: 'IPTV aboneliğinin süresi dolmuş. Yayınlar açılmayabilir; aboneliğini yenilemen gerekiyor.',
        });
    else if (facts?.expires) {
        const days = daysLeft(facts.expires, now);
        if (days <= EXPIRY_WARNING_DAYS)
            out.push({
                kind: 'expiring',
                text:
                    days <= 1
                        ? `IPTV aboneliğin bugün bitiyor (${date(facts.expires)}).`
                        : `IPTV aboneliğinin bitmesine ${days} gün kaldı (${date(facts.expires)}).`,
            });
    }
    if (deadCount >= DEAD_WARNING_COUNT)
        out.push({
            kind: 'dead',
            text: `Son 6 saatte ${deadCount} kanal açılmadı. Sorun sağlayıcıda olabilir; Ayarlar › Kaynak durumu'na bak.`,
        });
    return out;
}

function activeXtream(tv: TvModel) {
    const source = tv.data.sources.find((s) => s.id === tv.data.activeId);
    return source?.provider === 'xtream' ? source : undefined;
}

const today = () => new Date().toDateString();

function dismissed(): Record<string, string> {
    try {
        return JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '{}') || {};
    } catch {
        return {};
    }
}

/** Home: one line per warning, "Tamam" hides it until tomorrow. */
export function SourceHealthBanner({ tv }: { tv: TvModel }) {
    const [, setRevision] = useState(0);
    const source = activeXtream(tv);
    if (!source) return null;
    const hidden = dismissed();
    const warnings = healthWarnings(
        accountFacts(source.id),
        deadChannels().length,
        Date.now()
    ).filter((w) => hidden[w.kind] !== today());
    if (!warnings.length) return null;
    return (
        <section class="source-health-banner" role="status">
            {warnings.map((warning) => (
                <div
                    key={warning.kind}
                    class={`source-health-line is-${warning.kind}`}
                >
                    <span aria-hidden="true">⚠</span>
                    <p>{warning.text}</p>
                    <button
                        data-focus={`health-ok-${warning.kind}`}
                        onClick={() => {
                            try {
                                localStorage.setItem(
                                    DISMISS_KEY,
                                    JSON.stringify({
                                        ...dismissed(),
                                        [warning.kind]: today(),
                                    })
                                );
                            } catch {
                                // Shown again next time; harmless.
                            }
                            setRevision((n) => n + 1);
                        }}
                    >
                        Tamam
                    </button>
                </div>
            ))}
        </section>
    );
}

/** Settings › Kaynak durumu. */
export function SourceHealthSettings({ tv }: { tv: TvModel }) {
    const source = activeXtream(tv);
    const facts = source ? accountFacts(source.id) : undefined;
    const dead = deadChannels();
    const now = Date.now();
    return (
        <>
            <h2>Kaynak durumu</h2>
            <p class="muted">
                Uygulama her bağlandığında IPTV hesabının bitiş tarihini okur.
                Bitişe {EXPIRY_WARNING_DAYS} gün kala ya da son 6 saatte{' '}
                {DEAD_WARNING_COUNT} veya daha çok kanal açılmazsa Ana sayfada
                uyarı çıkar.
            </p>
            {!source ? (
                <p class="muted">Seçili kaynak Xtream değil.</p>
            ) : (
                <div class="health-facts">
                    <p>
                        <strong>Kaynak:</strong> {source.name}
                    </p>
                    <p>
                        <strong>Abonelik bitişi:</strong>{' '}
                        {!facts
                            ? 'Henüz okunmadı'
                            : facts.expired
                              ? 'Süresi dolmuş'
                              : facts.expires
                                ? `${date(facts.expires)} · ${Math.max(0, daysLeft(facts.expires, now))} gün kaldı`
                                : 'Süresiz'}
                    </p>
                    {facts?.maxConnections !== undefined ? (
                        <p>
                            <strong>Bağlantı:</strong>{' '}
                            {facts.activeConnections ?? 0} /{' '}
                            {facts.maxConnections} kullanımda
                        </p>
                    ) : null}
                    {facts ? (
                        <p class="muted">
                            Son kontrol:{' '}
                            {new Date(facts.checkedAt).toLocaleString('tr-TR')}
                        </p>
                    ) : null}
                </div>
            )}
            <h3>Son 6 saatte açılmayan kanallar</h3>
            {!dead.length ? (
                <p class="muted">Açılmayan kanal yok.</p>
            ) : (
                <div class="hidden-list" data-tv-scroll tabIndex={0}>
                    {dead.slice(0, 30).map((channel) => (
                        <p key={channel.id}>
                            ⚠ {channel.title || 'Adı bilinmeyen kanal'} ·{' '}
                            {new Date(channel.at).toLocaleTimeString('tr-TR', {
                                hour: '2-digit',
                                minute: '2-digit',
                            })}
                        </p>
                    ))}
                </div>
            )}
        </>
    );
}
