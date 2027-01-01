import { useEffect, useRef, useState } from 'preact/hooks';
import { launch } from '@iptvnator/tv/data-access';
import type { HomeRow } from './home-rows';
import type { TvModel } from './use-tv';
import { restoreFocus } from '@iptvnator/tv/ui';
import { popularRowsDone } from './use-popular-rows';
import { currentLaunchParams, launchStartsInSettings } from './launch-source';

/** Longest wait for the lists before Home opens anyway. */
const LISTS_MS = 30_000;
/** Longest extra wait for the Home rows once the lists are in. */
const ROWS_MS = 30_000;
/** With the rows of the last visit at hand Home opens sooner anyway. */
const KEPT_MS = 20_000;
/** Longest extra wait for this week's rows once everything else is in. */
const EXTRAS_MS = 5_000;
const LOOK_MS = 400;

/**
 * A launch screen that stays until the source is connected, its lists and
 * search titles are in memory and the Home rows are ready. Mimet: the owner
 * prefers a slower start to an app that works in the background while they
 * browse (2027-01-01). Every wait has an end. Shown once per launch.
 */
export function useStartupSplash(
    tv: TvModel,
    rows: HomeRow[],
    /** Home already shows the rows of the last visit: a shorter wait. */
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
    const [prepared, setPrepared] = useState(false);
    const [extras, setExtras] = useState(false);
    const started = useRef(0);
    const first = useRef(true);
    if (first.current) {
        first.current = false;
        // Before the source connects: its work starts at full speed.
        launch.loading = state === 'pending';
    }
    const end = () => {
        launch.loading = false;
        setState('done');
    };
    const lists = tv.home.length > 0;
    useEffect(() => {
        if (state !== 'pending' || !tv.storageReady) return;
        const wanted = tv.data.sources.length > 0 && tv.route.view === 'home';
        started.current = Date.now();
        if (wanted) setState('shown');
        else end();
    }, [state, tv.storageReady]);
    useEffect(() => {
        if (state !== 'shown') return;
        const id = setTimeout(
            () => setTimedOut(true),
            kept ? KEPT_MS : LISTS_MS
        );
        return () => clearTimeout(id);
    }, [state, kept]);
    const client = tv.guideClient;
    const sourceId = tv.data.activeId;
    useEffect(() => {
        if (state !== 'shown' || !client) return;
        let ready = 0;
        const id = setInterval(() => {
            if (client.prepared?.() === false) return;
            setPrepared(true);
            ready = ready || Date.now();
            if (
                client.eachTitle &&
                !popularRowsDone(sourceId) &&
                Date.now() - ready < EXTRAS_MS
            )
                return;
            setExtras(true);
            clearInterval(id);
        }, LOOK_MS);
        return () => clearInterval(id);
    }, [state, client, sourceId]);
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
            (lists && ((rows.length > 0 && extras) || rowsTimedOut)));
    useEffect(() => {
        if (!finished) return;
        end();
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
            { label: 'Arama listesi hazırlanıyor', done: prepared },
        ],
        skip: () => {
            end();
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
