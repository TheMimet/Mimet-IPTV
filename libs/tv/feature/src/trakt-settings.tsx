import { useEffect, useRef, useState } from 'preact/hooks';
import type { TraktCode } from '@iptvnator/shared/interfaces';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { TvModel } from './use-tv';

type Step =
    | { kind: 'idle'; note?: string }
    | { kind: 'busy' }
    | { kind: 'code'; code: TraktCode };

/** Why a request failed, in words. */
function failure(error: unknown): string {
    const message = (error as Error)?.message || '';
    if (message.includes('503'))
        return 'Trakt bağlantısı henüz hazır değil. Biraz sonra tekrar dene.';
    return 'Trakt’a ulaşılamadı. İnternet bağlantısını kontrol edip tekrar dene.';
}

/**
 * Mimet: connect the Xtream account to Trakt with a code typed at
 * trakt.tv/activate; titles watched there then show as watched here.
 */
export function TraktSettings({ tv }: { tv: TvModel }) {
    const client = tv.trakt.clientFor(tv.data.activeId);
    const [step, setStep] = useState<Step>({ kind: 'idle' });
    const alive = useRef(true);
    useEffect(
        () => () => {
            alive.current = false;
        },
        []
    );

    // The pressed button goes away with each step: focus its successor.
    const connected = !!client?.connected();
    useEffect(() => {
        if (step.kind === 'busy') return;
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body && active.isConnected) return;
        restoreFocus(
            step.kind === 'code'
                ? 'trakt:cancel'
                : connected
                  ? 'trakt:refresh'
                  : 'trakt:connect',
            'settings:trakt'
        );
    }, [step, connected]);

    // Waiting for the code: ask every few seconds until it was typed.
    useEffect(() => {
        if (step.kind !== 'code' || !client) return;
        const { code } = step;
        const until = Date.now() + code.expires * 1000;
        let timer: ReturnType<typeof setTimeout>;
        const check = async () => {
            if (!alive.current) return;
            if (Date.now() > until) {
                setStep({
                    kind: 'idle',
                    note: 'Kodun süresi doldu. Yeni kod al.',
                });
                return;
            }
            try {
                const state = await client.poll(code.device);
                if (!alive.current) return;
                if (state === 'connected') {
                    tv.trakt.publish();
                    setStep({ kind: 'idle', note: 'Trakt bağlandı.' });
                    return;
                }
                if (state !== 'pending') {
                    setStep({
                        kind: 'idle',
                        note:
                            state === 'denied'
                                ? 'Trakt’ta izin verilmedi.'
                                : 'Kodun süresi doldu. Yeni kod al.',
                    });
                    return;
                }
            } catch {
                // A dropped request: try again on the next turn.
            }
            timer = setTimeout(check, Math.max(5, code.interval) * 1000);
        };
        timer = setTimeout(check, Math.max(5, code.interval) * 1000);
        return () => clearTimeout(timer);
    }, [step, client]);

    if (!client)
        return (
            <section class="trakt-settings">
                <h2>Trakt</h2>
                <p class="muted">
                    Trakt eşleştirmesi Xtream kaynaklarıyla çalışır. Önce bir
                    Xtream kaynağı seç.
                </p>
            </section>
        );

    const connect = async () => {
        setStep({ kind: 'busy' });
        try {
            const code = await client.start();
            if (alive.current) setStep({ kind: 'code', code });
        } catch (error) {
            if (alive.current) setStep({ kind: 'idle', note: failure(error) });
        }
    };
    const refresh = async () => {
        setStep({ kind: 'busy' });
        try {
            await client.refresh(true);
            tv.trakt.publish();
            if (alive.current)
                setStep({ kind: 'idle', note: 'Liste yenilendi.' });
        } catch (error) {
            if (alive.current) setStep({ kind: 'idle', note: failure(error) });
        }
    };
    const disconnect = async () => {
        setStep({ kind: 'busy' });
        try {
            await client.disconnect();
            tv.trakt.publish();
            if (alive.current)
                setStep({ kind: 'idle', note: 'Trakt bağlantısı kesildi.' });
        } catch (error) {
            if (alive.current) setStep({ kind: 'idle', note: failure(error) });
        }
    };
    const list = client.current();
    const busy = step.kind === 'busy';
    return (
        <section class="trakt-settings">
            <h2>Trakt</h2>
            <p class="muted">
                Trakt’ta izledim diye işaretlediğin filmler ve bölümler burada
                da izlendi görünür; dizilerde sıradaki bölüm ona göre ilerler.
                Telefon ve bilgisayar aynı bağlantıyı kullanır.
            </p>
            {step.kind === 'code' ? (
                <div class="trakt-code" aria-live="polite">
                    <p>
                        Telefonundan <strong>{step.code.url}</strong> adresine
                        gir ve bu kodu yaz:
                    </p>
                    <p class="trakt-code-value">{step.code.code}</p>
                    <p class="muted">
                        Kod girilince burası kendiliğinden güncellenir.
                    </p>
                    <div class="actions">
                        <button
                            data-focus="trakt:cancel"
                            onClick={() => setStep({ kind: 'idle' })}
                        >
                            Vazgeç
                        </button>
                    </div>
                </div>
            ) : client.connected() ? (
                <>
                    <p class="trakt-state" aria-live="polite">
                        Bağlı{client.user() ? `: ${client.user()}` : ''}.{' '}
                        {list
                            ? `${list.size} film ve dizi eşleşmeye hazır.`
                            : ''}
                    </p>
                    <div class="actions">
                        <button
                            data-focus="trakt:refresh"
                            disabled={busy}
                            onClick={() => void refresh()}
                        >
                            Şimdi yenile
                        </button>
                        <button
                            data-focus="trakt:disconnect"
                            disabled={busy}
                            onClick={() => void disconnect()}
                        >
                            Bağlantıyı kes
                        </button>
                    </div>
                </>
            ) : (
                <div class="actions">
                    <button
                        data-focus="trakt:connect"
                        disabled={busy}
                        onClick={() => void connect()}
                    >
                        Trakt’a bağlan
                    </button>
                </div>
            )}
            {step.kind === 'idle' && step.note ? (
                <p class="muted" aria-live="polite">
                    {step.note}
                </p>
            ) : null}
        </section>
    );
}
