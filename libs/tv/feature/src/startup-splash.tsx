import { useEffect, useRef, useState } from 'preact/hooks';
import type { HomeRow } from './home-rows';
import type { TvModel } from './use-tv';
import { restoreFocus } from '@iptvnator/tv/ui';
import { currentLaunchParams, launchStartsInSettings } from './launch-source';

/** Longest wait for the lists before Home opens anyway. */
const LISTS_MS = 30_000;
/** Longest extra wait for the Home rows once the lists are in. */
const ROWS_MS = 30_000;

/**
 * A launch screen that stays until the source is connected, its lists are
 * downloaded and the first Home rows are ready, so Home opens complete
 * instead of filling in while the viewer browses. Shown once per launch.
 */
export function useStartupSplash(
    tv: TvModel,
    rows: HomeRow[],
    /** Home already shows the rows of the last visit: nothing to wait for. */
    kept = false
) {
    const [state, setState] = useState<'pending' | 'shown' | 'done'>(
        // Automated browser checks drive the English interface directly;
        // a Settings start is for reading Diagnostics without Home.
        navigator.webdriver || launchStartsInSettings(currentLaunchParams())
            ? 'done'
            : 'pending'
    );
    // Timers, not a ticking clock: a re-render of the whole app every
    // second is too much for a 2019 TV while it parses large lists.
    const [timedOut, setTimedOut] = useState(false);
    const [rowsTimedOut, setRowsTimedOut] = useState(false);
    const started = useRef(0);
    const lists = tv.home.length > 0;
    useEffect(() => {
        if (state !== 'pending' || !tv.storageReady) return;
        const wanted =
            tv.data.sources.length > 0 && tv.route.view === 'home' && !kept;
        started.current = Date.now();
        setState(wanted ? 'shown' : 'done');
    }, [state, tv.storageReady]);
    useEffect(() => {
        if (state !== 'shown') return;
        const id = setTimeout(() => setTimedOut(true), LISTS_MS);
        return () => clearTimeout(id);
    }, [state]);
    useEffect(() => {
        if (state !== 'shown' || !lists) return;
        const id = setTimeout(() => setRowsTimedOut(true), ROWS_MS);
        return () => clearTimeout(id);
    }, [state, lists]);
    const finished =
        state === 'shown' &&
        (tv.providerFailed ||
            !!tv.error ||
            tv.route.view !== 'home' ||
            timedOut ||
            (lists && (rows.length > 0 || rowsTimedOut)));
    useEffect(() => {
        if (!finished) return;
        setState('done');
        // The skip button had focus; give it to Home so the remote works at once.
        restoreFocus('nav:home');
    }, [finished]);
    return {
        visible: state === 'shown' && !finished,
        started: started.current,
        steps: [
            { label: 'Kaynağa bağlanılıyor', done: !!tv.ready },
            { label: 'Film ve dizi listeleri indiriliyor', done: lists },
            { label: 'Ana sayfa hazırlanıyor', done: rows.length > 0 },
        ],
        skip: () => {
            setState('done');
            restoreFocus('nav:home');
        },
    };
}

export function StartupSplash({
    splash,
}: {
    splash: ReturnType<typeof useStartupSplash>;
}) {
    const [, tick] = useState(0);
    useEffect(() => {
        if (!splash.visible) return;
        const id = setInterval(() => tick((n) => n + 1), 1000);
        return () => clearInterval(id);
    }, [splash.visible]);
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
                            ((splash.steps.filter((s) => s.done).length + 0.5) /
                                splash.steps.length) *
                                100
                        )}%`,
                    }}
                />
            </div>
            <p class="muted">
                Büyük listeler ilk açılışta biraz sürebilir ·{' '}
                {Math.floor((Date.now() - splash.started) / 1000)} sn
            </p>
            <button data-focus="startup-skip" autoFocus onClick={splash.skip}>
                Beklemeden aç
            </button>
        </section>
    );
}
