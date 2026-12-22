import { DestroyRef, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import {
    notifyMimetListsChanged,
    onMimetListsChanged,
    readReminders,
    toggleReminder,
    type MimetScheduledRecording,
    type ProgramReminder,
} from '@iptvnator/shared/interfaces';
import { LazySnackBar, SettingsStore } from '@iptvnator/services';
import type { EpgProgramActivationEvent } from '@iptvnator/ui/epg';
import {
    XtreamStore,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/**
 * Mimet: the guide's "🔔 Hatırlat" (every app, shared by the sync) and
 * "● Kaydet" (desktop: the app records the broadcast by itself at its time).
 */
export class MimetGuideActions {
    private readonly store = inject(XtreamStore);
    private readonly urls = inject(XtreamUrlService);
    private readonly settings = inject(SettingsStore);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly remindersRevision = signal(0);
    private readonly scheduled = signal<MimetScheduledRecording[]>([]);
    readonly canRecord = !!window.electron?.mimetScheduleRecording;

    constructor() {
        const off = onMimetListsChanged((name) => {
            if (name === 'reminders')
                this.remindersRevision.update((n) => n + 1);
        });
        inject(DestroyRef).onDestroy(off);
        void this.refreshScheduled();
    }

    private async refreshScheduled() {
        if (!this.canRecord) return;
        try {
            this.scheduled.set(
                (await window.electron.mimetListScheduledRecordings?.()) ?? []
            );
        } catch {
            /* No schedule list: buttons still work. */
        }
    }

    reminderStarts(item: XtreamLiveChannelItem | null): number[] | null {
        this.remindersRevision();
        if (!item?.xtream_id) return null;
        const id = String(item.xtream_id);
        return readReminders(window.localStorage, Date.now())
            .filter((r) => r.channelId === id)
            .map((r) => r.start);
    }

    recordStarts(item: XtreamLiveChannelItem | null): number[] | null {
        if (!this.canRecord || !item?.xtream_id) return null;
        const id = String(item.xtream_id);
        return this.scheduled()
            .filter((r) => r.channelId === id)
            .map((r) => r.start);
    }

    /** Answers true when the event was a Mimet action and is handled. */
    handle(
        event: EpgProgramActivationEvent,
        item: XtreamLiveChannelItem | null
    ): boolean {
        if (event.type !== 'remind' && event.type !== 'record') return false;
        if (!item?.xtream_id || !event.startMs || !event.stopMs) return true;
        if (event.type === 'remind') this.remind(event, item);
        else void this.record(event, item);
        return true;
    }

    private remind(
        event: EpgProgramActivationEvent,
        item: XtreamLiveChannelItem
    ) {
        const reminder: ProgramReminder = {
            channelId: String(item.xtream_id),
            channelName: item.title || item.name || '',
            title: event.program.title || '',
            start: event.startMs ?? 0,
            end: event.stopMs ?? 0,
        };
        const logo = item.stream_icon || item.poster_url;
        if (logo) reminder.logo = logo;
        const place = this.store.currentPlaylist()?.id;
        if (place) reminder.place = place;
        const on = toggleReminder(window.localStorage, reminder, Date.now());
        notifyMimetListsChanged('reminders');
        void this.snack.open(
            this.translate.instant(
                on ? 'MIMET.REMIND.ADDED' : 'MIMET.REMIND.REMOVED'
            ),
            undefined,
            { duration: 3000 }
        );
        if (
            on &&
            'Notification' in window &&
            Notification.permission === 'default'
        )
            void Notification.requestPermission().catch(() => undefined);
    }

    private async record(
        event: EpgProgramActivationEvent,
        item: XtreamLiveChannelItem
    ) {
        const playlist = this.store.currentPlaylist();
        if (!playlist) return;
        const id = `${playlist.id}:${item.xtream_id}:${event.startMs}`;
        try {
            const existing = this.scheduled().some((r) => r.id === id);
            const list = existing
                ? await window.electron.mimetCancelRecording?.(id)
                : await window.electron.mimetScheduleRecording?.({
                      id,
                      url: this.urls.constructLiveUrl(
                          playlist,
                          item.xtream_id,
                          'ts'
                      ),
                      channelName: item.title || item.name || '',
                      title: event.program.title || '',
                      start: event.startMs ?? 0,
                      end: event.stopMs ?? 0,
                      directory: this.settings.recordingFolder?.() || '',
                      playlistId: playlist.id,
                      playlistName: playlist.name,
                      logo: item.stream_icon || item.poster_url || undefined,
                      channelId: String(item.xtream_id),
                  });
            this.scheduled.set(list ?? []);
            const weekly = !existing && window.electron.mimetSetWeeklyRecording;
            const message = await this.snack.open(
                this.translate.instant(
                    existing ? 'MIMET.RECORD.REMOVED' : 'MIMET.RECORD.ADDED'
                ),
                weekly
                    ? this.translate.instant('MIMET.RECORD.WEEKLY')
                    : undefined,
                { duration: weekly ? 8000 : 4000 }
            );
            if (weekly && message)
                message.onAction().subscribe(() => {
                    void weekly(id, true).then(
                        (planned) => {
                            this.scheduled.set(planned);
                            void this.snack.open(
                                this.translate.instant(
                                    'MIMET.RECORD.WEEKLY_ON'
                                ),
                                undefined,
                                { duration: 5000 }
                            );
                        },
                        () => undefined
                    );
                });
        } catch {
            void this.snack.open(
                this.translate.instant('MIMET.RECORD.FAILED'),
                undefined,
                { duration: 4000 }
            );
        }
    }
}
