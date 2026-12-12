import { useEffect, useRef, useState } from 'preact/hooks';
import type { HomeRow } from './home-rows';
import type { TvModel } from './use-tv';

/** Longest wait for the lists before Home opens anyway. */
const LISTS_MS = 120_000;
/** Longest extra wait for the Home rows once the lists are in. */
const ROWS_MS = 30_000;

/**
 * A launch screen that stays until the source is connected, its lists are
 * downloaded and the first Home rows are ready, so Home opens complete
 * instead of filling in while the viewer browses. Shown once per launch.
 */
export function useStartupSplash(tv: TvModel, rows: HomeRow[]) {
    const [state, setState] = useState<'pending' | 'shown' | 'done'>(
        // Automated browser checks drive the English interface directly.
        navigator.webdriver ? 'done' : 'pending'
    );
    const started = useRef(0);
    const listsAt = useRef(0);
    const [, tick] = useState(0);
    const lists = tv.home.length > 0;
    useEffect(() => {
        if (state !== 'pending' || !tv.storageReady) return;
        const wanted = tv.data.sources.length > 0 && tv.route.view === 'home';
        started.current = Date.now();
        setState(wanted ? 'shown' : 'done');
    }, [state, tv.storageReady]);
    useEffect(() => {
        if (state !== 'shown') return;
        const id = setInterval(() => tick((n) => n + 1), 1000);
        return () => clearInterval(id);
    }, [state]);
    if (lists && !listsAt.current) listsAt.current = Date.now();
    const now = Date.now();
    const finished =
        state === 'shown' &&
        (tv.providerFailed ||
            !!tv.error ||
            tv.route.view !== 'home' ||
            now - started.current > LISTS_MS ||
            (lists && (rows.length > 0 || now - listsAt.current > ROWS_MS)));
    useEffect(() => {
        if (finished) setState('done');
    }, [finished]);
    return {
        visible: state === 'shown' && !finished,
        steps: [
            { label: 'Kaynağa bağlanılıyor', done: !!tv.ready },
            { label: 'Film, dizi ve kanal listeleri indiriliyor', done: lists },
            { label: 'Ana sayfa hazırlanıyor', done: rows.length > 0 },
        ],
        seconds: Math.floor((now - started.current) / 1000),
        skip: () => setState('done'),
    };
}

export function StartupSplash({
    splash,
}: {
    splash: ReturnType<typeof useStartupSplash>;
}) {
    useEffect(() => {
        if (!splash.visible) return;
        // Launch restores focus to the menu behind; the skip button keeps it.
        const id = setTimeout(() => {
            const button = document.querySelector<HTMLElement>(
                '[data-focus="startup-skip"]'
            );
            if (button && document.activeElement !== button) button.focus();
        }, 300);
        return () => clearTimeout(id);
    }, [splash.visible]);
    if (!splash.visible) return null;
    const current = splash.steps.findIndex((step) => !step.done);
    return (
        <section class="startup-splash" role="status" aria-live="polite">
            <div class="wordmark startup-wordmark">
                Mimet<span>IPTV</span>
            </div>
            <ol class="startup-steps">
                {splash.steps.map((step, index) => (
                    <li
                        key={step.label}
                        class={
                            step.done
                                ? 'done'
                                : index === current
                                  ? 'active'
                                  : undefined
                        }
                    >
                        <span aria-hidden="true">
                            {step.done ? '✓' : index === current ? '•' : '○'}
                        </span>
                        {step.label}
                    </li>
                ))}
            </ol>
            <div class="startup-bar" aria-hidden="true">
                <div
                    style={{
                        width: `${Math.round(
                            ((splash.steps.filter((s) => s.done).length +
                                0.5) /
                                splash.steps.length) *
                                100
                        )}%`,
                    }}
                />
            </div>
            <p class="muted">
                Büyük listeler ilk açılışta biraz sürebilir · {splash.seconds} sn
            </p>
            <button data-focus="startup-skip" autoFocus onClick={splash.skip}>
                Beklemeden aç
            </button>
        </section>
    );
}
