import { useSourceActions } from './use-source-actions';
import { usePlayerPlaylist } from './use-player-playlist';
import { HomeSourceStatus } from './home-source-status';
import { ProgressSaveNotice } from './progress-save-notice';
import { LiveOverlay, useLiveOverlay } from './live-overlay';
import { useLiveBrowse } from './use-live-browse';
import { useVodSequence } from './use-vod-sequence';
import { useHomeFeature } from './use-home-feature';
import { useHomeRows } from './home-rows';
import { useNewEpisodes } from './use-new-episodes';
import { ReminderCard, useReminderAlerts } from './use-reminders';
import { useSuggestionRow } from './use-suggestion-row';
import { smoothMode } from './smooth-mode';
import { usePopularRows } from './use-popular-rows';
import type { HomeRow } from './home-rows';

/** Rotten Tomatoes and "Bunu sevdiysen" go after the first row. */
function withExtras(rows: HomeRow[], extras: HomeRow[]) {
    return rows.slice(0, 1).concat(extras, rows.slice(1));
}
import { openWhileFocused } from './nav-open';
import { pickSurprise } from './home-surprise';
import { StartupSplash, useStartupSplash } from './startup-splash';
import { PageHeader } from './page-header';
import { Favorites } from './favorites';
import { History } from './history';
import { usePlayerControls } from './player-controls';
import { useEffect, useRef } from 'preact/hooks';
import { useTv } from './use-tv';
import { mainNavigation } from './navigation';
import { Sources } from './forms';
import { Settings } from './settings';
import type { TvBuildInfo } from './about';
import type { SettingsMemory } from './settings-navigation';
import { Home, CatalogScreen } from './screens';
import { Detail } from './detail';
import { useDetailSeason } from './use-detail-season';
import { Live } from './live';
import { Backdrop, TvIcon } from '@iptvnator/tv/ui';
import { useMetadata } from './use-metadata';
import { useSeriesContext } from './use-series-context';
import { useSeriesDetails } from './use-series-details';
import { NativePlayerView } from './native-player-view';
import { useTvRemote } from './use-tv-remote';
import { usePhoneRemote } from './use-phone-remote';
import { useBackendUnavailable } from './use-backend-unavailable';
import {
    currentLaunchParams,
    launchStartsInSettings,
    useLaunchSource,
} from './launch-source';
import { ConnectionAlerts } from './connection-alerts';
import { PersonPage } from './person-page';
import type { FilmographyMemory } from './use-filmography-search';
export function TvApp({ buildInfo }: { buildInfo: TvBuildInfo }) {
    const personMemory = useRef<FilmographyMemory>(new WeakMap());
    const settingsMemory = useRef<SettingsMemory>({
        category: 'connection',
        controls: {},
        scroll: {},
    });
    const video = useRef<HTMLVideoElement>(null);
    const tv = useTv(video);
    useLaunchSource(tv);
    const backendUnavailable = useBackendUnavailable({
        enabled: tv.connectionEnabled,
        connecting: tv.connecting,
        backendConnected: tv.backend.connected,
        providerReady: tv.ready > 0,
        server: tv.data.backend,
        retry: tv.retryConnection,
    });
    const detailSeason = useDetailSeason(tv.route);
    const seriesDetails = useSeriesDetails(tv);
    const homeActions = useSourceActions(tv, seriesDetails);
    const back = () => {
        homeActions.leave();
        tv.back();
    };
    useTvRemote({
        back,
        stop: () => {
            homeActions.leave();
            tv.stop();
        },
        fullscreen: tv.fullscreen,
        player: tv.player.current,
        restore: tv.restorePlaybackFocus,
        startOver: tv.startOver,
    });
    usePhoneRemote(tv, () => {
        homeActions.leave();
        tv.stop();
    });
    useSeriesContext(tv);
    const browse = useLiveBrowse(tv);
    const overlay = useLiveOverlay(tv, browse);
    const playlist = usePlayerPlaylist(tv, browse);
    useEffect(() => {
        const position = () => {
            const rect = document
                .querySelector('.preview-placeholder')
                ?.getBoundingClientRect();
            const frame = document.querySelector<HTMLElement>(
                '.native-player.preview'
            );
            if (rect && frame)
                Object.assign(frame.style, {
                    left: `${rect.left}px`,
                    top: `${rect.top}px`,
                    width: `${rect.width}px`,
                    height: `${rect.height}px`,
                });
        };
        position();
        window.addEventListener('resize', position);
        document.addEventListener('scroll', position, true);
        return () => {
            window.removeEventListener('resize', position);
            document.removeEventListener('scroll', position, true);
        };
    });
    const r = tv.route;
    const vod = useVodSequence(tv);
    const feature = useHomeFeature(
        tv,
        homeActions.leave,
        vod.lists,
        vod.revision
    );
    // A Settings start ({"start":"settings"}) loads no Home rows this session.
    const settingsStart = useRef(launchStartsInSettings(currentLaunchParams()));
    const homeRows = useHomeRows(
        tv.guideClient,
        tv.data.activeId,
        r.view === 'home' && !settingsStart.current,
        tv.data.tmdb
    );
    const splash = useStartupSplash(tv, homeRows);
    const newEpisodes = useNewEpisodes(tv);
    const suggestions = useSuggestionRow(
        tv.guideClient,
        tv.data.activeId,
        r.view === 'home' && !settingsStart.current && homeRows.length > 0,
        tv.data.tmdb,
        tv.data.history
    );
    const popular = usePopularRows(
        tv.guideClient,
        tv.data.activeId,
        r.view === 'home' && !settingsStart.current && homeRows.length > 0
    );
    const reminderAlerts = useReminderAlerts(tv);
    const surprising = useRef<AbortController>();
    useEffect(() => {
        if (r.view !== 'home') surprising.current?.abort();
    }, [r.view]);
    // Mimet: read on every change of screen, so the setting works at once.
    const smooth = smoothMode();
    const cinematic = r.view === 'home' || r.view === 'detail';
    // Home looks nothing up: no showcase, the lightest screen.
    const metadata = useMetadata(
        r.view === 'detail' ? tv.selected : undefined,
        tv.data.tmdb
    );
    const display = {
        ...tv,
        selected: r.view === 'detail' ? metadata.item : tv.selected,
    };
    const element = video.current;
    const controls = usePlayerControls(
        tv.fullscreen,
        !!overlay.panel || (element?.paused ?? true)
    );
    const openSources = () => {
        homeActions.leave();
        tv.navigate('sources');
    };
    return (
        <div
            class={`tv-app ${tv.data.layout}${smooth ? ' smooth' : ''}`}
            onMouseMove={(event) => {
                if (!event.movementX && !event.movementY) return;
                const button = (event.target as HTMLElement).closest('button');
                if (
                    button &&
                    !button.hasAttribute('data-tv-pointer-only') &&
                    button !== document.activeElement
                )
                    button.focus({ preventScroll: true });
            }}
        >
            {!tv.storageReady ? (
                <section
                    class="source-form storage-recovery"
                    aria-label="Saved TV data"
                >
                    <h1>Mimet IPTV</h1>
                    {tv.storageError ? (
                        <>
                            <p role="alert">{tv.storageError}</p>
                            <button
                                autoFocus
                                onClick={() => void tv.retryStorage()}
                            >
                                Retry reading saved data
                            </button>
                        </>
                    ) : (
                        <p role="status">Loading saved TV data…</p>
                    )}
                </section>
            ) : null}
            <StartupSplash splash={splash} />
            <aside
                hidden={tv.fullscreen || !tv.storageReady}
                // Netflix-style: icons only until the menu has focus.
                ref={openWhileFocused}
            >
                <div class="wordmark">
                    Mimet<span>IPTV</span>
                </div>
                <nav aria-label="Main navigation">
                    {mainNavigation.map(([view, label]) => (
                        <button
                            data-focus={`nav:${view}`}
                            aria-current={r.view === view ? 'page' : undefined}
                            onClick={() => {
                                homeActions.leave();
                                tv.navigate(view);
                            }}
                        >
                            <span class="nav-icon" aria-hidden="true">
                                <TvIcon name={view} />
                            </span>
                            {label}
                        </button>
                    ))}
                </nav>
                <div class="side-caption">
                    YOUR SOURCES.
                    <br />
                    YOUR SCREEN.
                </div>
            </aside>
            <main
                data-view={r.view}
                hidden={tv.fullscreen || !tv.storageReady}
                class={
                    cinematic
                        ? `cinematic-page ${r.view}-page`
                        : r.view === 'settings'
                          ? 'settings-page'
                          : r.view === 'live'
                            ? 'live-page'
                            : ''
                }
            >
                {cinematic && !smooth ? (
                    // Home: the header title's own provider artwork, one
                    // image and no lookups (Netflix-style, 2026-12-13).
                    <Backdrop
                        item={r.view === 'home' ? feature.item : metadata.item}
                    />
                ) : null}
                <PageHeader tv={tv} cancelOpening={homeActions.leave} />
                <HomeSourceStatus actions={homeActions} />
                {metadata.failed ? (
                    <div class="metadata-notice" role="status">
                        TMDB is unavailable. Showing provider information.
                        <button onClick={metadata.retry}>Retry metadata</button>
                    </div>
                ) : null}
                <ConnectionAlerts
                    backendError={backendUnavailable.error}
                    retryBackend={backendUnavailable.tryAgain}
                    openBackendSources={openSources}
                    error={tv.error}
                    retryError={tv.errorRetry}
                    retryErrorLabel={tv.errorRetryLabel}
                    dismissError={() => tv.setError('')}
                    editSources={openSources}
                />
                {!tv.fullscreen ? (
                    <ProgressSaveNotice
                        notice={tv.progressSaveNotice}
                        focusFallback={`nav:${r.view}`}
                    />
                ) : null}
                {tv.reconnectStatus ? (
                    <p role="status">{tv.reconnectStatus}</p>
                ) : null}
                {tv.busy ? (
                    <div class="loading" role="status">
                        Connecting to your source…
                    </div>
                ) : null}
                {r.view === 'home' ? (
                    <Home
                        tv={display}
                        feature={feature}
                        smooth={smooth}
                        rows={withExtras(
                            newEpisodes.row
                                ? [newEpisodes.row, ...homeRows]
                                : homeRows,
                            suggestions ? [...popular, suggestions] : popular
                        )}
                        badge={newEpisodes.badge}
                        surprise={() => {
                            // One pick at a time; a second press waits for the first.
                            if (surprising.current) return;
                            const controller = new AbortController();
                            surprising.current = controller;
                            const inProgress = feature.history.reduce<string[]>(
                                (ids, p) =>
                                    ids.concat(
                                        p.item.id,
                                        p.item.parentId ?? ''
                                    ),
                                []
                            );
                            pickSurprise(
                                tv.guideClient,
                                homeRows,
                                tv.home,
                                inProgress,
                                controller.signal
                            )
                                .then((pick) => {
                                    if (pick && !controller.signal.aborted)
                                        homeActions.open(pick);
                                })
                                .catch(() => undefined)
                                .then(() => {
                                    if (surprising.current === controller)
                                        surprising.current = undefined;
                                });
                        }}
                        actions={homeActions}
                        detailsBusy={seriesDetails.busy || homeActions.pending}
                    />
                ) : r.view === 'sources' ? (
                    <Sources tv={tv} />
                ) : r.view === 'settings' ? (
                    <Settings
                        tv={tv}
                        memory={settingsMemory.current}
                        buildInfo={buildInfo}
                    />
                ) : r.view === 'live' ? (
                    <Live
                        key={tv.data.activeId}
                        tv={tv}
                        browse={browse}
                        overlayOpen={overlay.panel === 'channels'}
                        openGuide={overlay.openGuide}
                        openGrid={overlay.openGrid}
                    />
                ) : r.view === 'favorites' ? (
                    <Favorites tv={tv} actions={homeActions} />
                ) : r.view === 'history' ? (
                    <History tv={tv} actions={homeActions} />
                ) : r.view === 'person' ? (
                    <PersonPage
                        key={`${tv.data.activeId}:${r.person?.tmdbId}`}
                        tv={tv}
                        client={metadata.client}
                        memory={personMemory.current}
                    />
                ) : r.view === 'detail' ? (
                    <Detail
                        key={r.item?.id}
                        tv={display}
                        metadataClient={metadata.client}
                        metadataLoading={metadata.loading}
                        season={detailSeason.season}
                        selectSeason={detailSeason.select}
                    />
                ) : (
                    <CatalogScreen tv={tv} />
                )}
            </main>
            <NativePlayerView
                tv={tv}
                video={video}
                controls={controls}
                overlay={overlay}
                seriesDetails={seriesDetails}
                vod={vod}
                back={back}
                openPlaylist={() => {
                    homeActions.leave();
                    playlist.open();
                }}
                previousChannel={{
                    pending: homeActions.pending,
                    play: () =>
                        tv.previousChannel &&
                        homeActions.previous(tv.previousChannel),
                }}
            />
            <LiveOverlay tv={tv} browse={browse} overlay={overlay} />
            <ReminderCard alerts={reminderAlerts} />
        </div>
    );
}
