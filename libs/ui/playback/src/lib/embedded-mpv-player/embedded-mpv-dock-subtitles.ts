import { Signal, signal } from '@angular/core';
import {
    downloadSubtitle,
    searchSubtitles,
    subtitleSearchEndpoint,
    subtitleSearchUrl,
    SubtitleServiceError,
    type SubtitleRequest,
    type SubtitleResult,
} from '@iptvnator/shared/interfaces';
import type {
    PlayerControlsCapabilities,
    PlayerControlsCommands,
    PlayerControlsState,
} from '../player-controls/player-controls.model';
import {
    SUBTITLE_DELAY_STEP_SECONDS,
    SUBTITLE_SIZE_PRESETS,
    subtitleDelayLabel,
} from '../player-controls/subtitle-style';
import type {
    EmbeddedMpvDockChip,
    EmbeddedMpvDockPanelView,
} from './embedded-mpv-dock-panels';

export interface EmbeddedMpvDockSubtitlesDeps {
    readonly capabilities: Signal<PlayerControlsCapabilities>;
    readonly state: Signal<PlayerControlsState>;
    readonly commands: PlayerControlsCommands;
    /** What is playing, as an OpenSubtitles query; null hides the search. */
    readonly request: () => SubtitleRequest | null;
    readonly translate: (key: string, params?: object) => string;
}

const SYNC_STATUS = {
    ready: '',
    listening: 'MIMET_PLAYER.DOCK_SYNC_LISTENING',
    done: 'MIMET_PLAYER.SUBTITLE_SYNC_DONE',
    unsure: 'MIMET_PLAYER.DOCK_SYNC_UNSURE',
    unreadable: 'MIMET_PLAYER.SUBTITLE_SYNC_UNREADABLE',
} as const;

/**
 * Mimet: the subtitle tools of the native-view dock. The settings panel that
 * holds them for the other players never opens there (the MPV picture covers
 * the page), so the search, a file, the timing and the text size live in the
 * dock's own Subtitles panel, inside the same fixed-height strip.
 */
export class EmbeddedMpvDockSubtitles {
    readonly view = signal<'tracks' | 'search' | 'timing'>('tracks');
    private readonly busy = signal(false);
    private readonly error = signal('');
    private readonly results = signal<SubtitleResult[]>([]);
    private readonly loadedId = signal('');
    /** The query the results belong to; a late answer to another is dropped. */
    private searched = '';

    constructor(private readonly deps: EmbeddedMpvDockSubtitlesDeps) {}

    /** The tools beside the track chips; they stay in sight with many tracks. */
    trackActions(): EmbeddedMpvDockChip[] {
        const { capabilities, state, commands } = this.deps;
        const actions: EmbeddedMpvDockChip[] = [];
        if (this.canAdd()) {
            if (commands.loadSubtitleText && this.deps.request())
                actions.push(
                    this.action('search', 'search', 'MIMET_PLAYER.DOCK_SEARCH')
                );
            actions.push(
                this.action('file', 'upload_file', 'MIMET_PLAYER.DOCK_FILE')
            );
        }
        if (capabilities().subtitleDelay && state().subtitlesEnabled)
            actions.push(
                this.action('timing', 'tune', 'MIMET_PLAYER.DOCK_TIMING')
            );
        return actions;
    }

    /** True when a film without any subtitle still needs the panel. */
    canAdd(): boolean {
        return (
            this.deps.capabilities().externalSubtitles &&
            !this.deps.state().isLive
        );
    }

    panel(): EmbeddedMpvDockPanelView | null {
        switch (this.view()) {
            case 'search':
                return this.searchPanel();
            case 'timing':
                return this.timingPanel();
            default:
                return null;
        }
    }

    /** Handles a chip of this class; false leaves it to the track list. */
    select(id: string): boolean {
        const { commands, state } = this.deps;
        const delay = state().subtitleDelaySeconds;
        switch (id) {
            case 'search':
                this.view.set('search');
                void this.search();
                return true;
            case 'file':
                commands.addExternalSubtitleFile();
                return true;
            case 'timing':
                this.view.set('timing');
                return true;
            case 'earlier':
                commands.setSubtitleDelay(delay - SUBTITLE_DELAY_STEP_SECONDS);
                return true;
            case 'later':
                commands.setSubtitleDelay(delay + SUBTITLE_DELAY_STEP_SECONDS);
                return true;
            case 'reset':
                commands.setSubtitleDelay(0);
                return true;
            case 'sync':
                commands.syncSubtitles?.();
                return true;
            case 'size':
                this.nextSize();
                return true;
        }
        const result = this.results().find((item) => `os-${item.id}` === id);
        if (result) void this.load(result);
        return !!result;
    }

    /** One step back; false when the panel itself should close. */
    back(): boolean {
        if (this.view() === 'tracks') return false;
        this.view.set('tracks');
        return true;
    }

    private searchPanel(): EmbeddedMpvDockPanelView {
        const { translate } = this.deps;
        const loaded = this.loadedId();
        const empty = !this.results().length;
        const status = this.busy()
            ? 'MIMET_PLAYER.SUBTITLE_SEARCHING'
            : this.error() ||
              (empty
                  ? 'MIMET_PLAYER.SUBTITLE_NONE'
                  : loaded
                    ? 'MIMET_PLAYER.DOCK_LOADED'
                    : '');
        return {
            kind: 'subtitle-search',
            title: translate('MIMET_PLAYER.DOCK_SEARCH'),
            status: status && translate(status),
            chips: this.results().map((item) => ({
                id: `os-${item.id}`,
                label: `${item.language.toUpperCase()} · ${item.name || 'OpenSubtitles'}`,
                selected: item.id === loaded,
            })),
            actions: this.trackActions().filter(({ id }) => id === 'timing'),
        };
    }

    private timingPanel(): EmbeddedMpvDockPanelView {
        const { capabilities, state, translate } = this.deps;
        const { subtitleSync, subtitleDelaySeconds, subtitleStyle } = state();
        const chips = [
            this.action('earlier', 'remove', 'MIMET_PLAYER.DOCK_EARLIER'),
            {
                id: 'reset',
                action: true,
                selected: false,
                label: translate('MIMET_PLAYER.DOCK_DELAY', {
                    delay: subtitleDelayLabel(subtitleDelaySeconds),
                }),
            },
            this.action('later', 'add', 'MIMET_PLAYER.DOCK_LATER'),
        ];
        if (subtitleSync)
            chips.push(
                subtitleSync === 'listening'
                    ? this.action('sync', 'stop', 'MIMET_PLAYER.DOCK_SYNC_STOP')
                    : this.action(
                          'sync',
                          'graphic_eq',
                          'MIMET_PLAYER.DOCK_SYNC'
                      )
            );
        if (capabilities().subtitleStyle)
            chips.push({
                id: 'size',
                icon: 'format_size',
                action: true,
                selected: false,
                label: translate('MIMET_PLAYER.DOCK_SIZE', {
                    size: subtitleStyle.sizePercent,
                }),
            });
        const status = subtitleSync ? SYNC_STATUS[subtitleSync] : '';
        return {
            kind: 'subtitle-timing',
            title: translate('MIMET_PLAYER.DOCK_TIMING'),
            status: status && translate(status),
            chips,
        };
    }

    private action(id: string, icon: string, key: string): EmbeddedMpvDockChip {
        return {
            id,
            icon,
            label: this.deps.translate(key),
            action: true,
            selected: false,
        };
    }

    private nextSize(): void {
        const style = this.deps.state().subtitleStyle;
        const next =
            SUBTITLE_SIZE_PRESETS.find(
                ({ value }) => value > style.sizePercent
            ) ?? SUBTITLE_SIZE_PRESETS[0];
        this.deps.commands.setSubtitleStyle({
            ...style,
            sizePercent: next.value,
        });
    }

    private async search(): Promise<void> {
        const request = this.deps.request();
        if (!request) return;
        const endpoint = subtitleSearchEndpoint(window);
        const query = subtitleSearchUrl(endpoint, request);
        // Opening the search again shows the same list without a new query.
        if (query === this.searched && (this.busy() || !this.error())) return;
        this.searched = query;
        this.results.set([]);
        this.loadedId.set('');
        await this.run(query, async () => {
            const found = await searchSubtitles(
                (url) => fetch(url),
                endpoint,
                request
            );
            if (this.searched === query) this.results.set(found);
        });
    }

    private async load(result: SubtitleResult): Promise<void> {
        if (this.busy()) return;
        const query = this.searched;
        await this.run(query, async () => {
            const text = await downloadSubtitle(
                (url) => fetch(url),
                subtitleSearchEndpoint(window),
                result.id
            );
            // Another film came on while this one's subtitle was on its way.
            const request = this.deps.request();
            if (
                !request ||
                subtitleSearchUrl(subtitleSearchEndpoint(window), request) !==
                    query
            )
                return;
            const added = await this.deps.commands.loadSubtitleText?.(
                text,
                result.name || 'opensubtitles'
            );
            if (added === false) throw new Error('subtitle not added');
            this.loadedId.set(result.id);
        });
    }

    private async run(query: string, work: () => Promise<void>) {
        this.busy.set(true);
        this.error.set('');
        let error = '';
        try {
            await work();
        } catch (failure) {
            const reason =
                failure instanceof SubtitleServiceError ? failure.reason : '';
            error =
                reason === 'not-configured'
                    ? 'MIMET_PLAYER.SUBTITLE_NOT_CONFIGURED'
                    : reason === 'quota'
                      ? 'MIMET_PLAYER.SUBTITLE_QUOTA'
                      : 'MIMET_PLAYER.SUBTITLE_FAILED';
        }
        if (this.searched !== query) return;
        this.error.set(error);
        this.busy.set(false);
    }
}
