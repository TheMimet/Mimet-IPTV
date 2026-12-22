import { inject, NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { LazySnackBar, PlaylistsService } from '@iptvnator/services';
import {
    nextReminderDelay,
    onMimetListsChanged,
    reminderClock,
    takeDueReminders,
    type Playlist,
    type ProgramReminder,
} from '@iptvnator/shared/interfaces';

/**
 * Mimet: programme reminders on the PC and phone. Five minutes before a
 * reminded broadcast a system notification (Windows toast) and an in-app
 * message offer to open the channel. Reminders set on the TV or another
 * device arrive through the watch sync.
 */
export class MimetReminderAlerts {
    private readonly router = inject(Router);
    private readonly zone = inject(NgZone);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly playlists = inject(PlaylistsService);
    private timer?: ReturnType<typeof setTimeout>;

    start(window: Window) {
        const schedule = () => {
            if (this.timer) clearTimeout(this.timer);
            this.timer = setTimeout(
                check,
                nextReminderDelay(window.localStorage, Date.now())
            );
        };
        const check = () => {
            for (const reminder of takeDueReminders(
                window.localStorage,
                Date.now()
            ))
                this.zone.run(() => this.show(window, reminder));
            schedule();
        };
        onMimetListsChanged((name) => name === 'reminders' && schedule());
        this.zone.runOutsideAngular(schedule);
    }

    private show(window: Window, reminder: ProgramReminder) {
        const minutes = Math.round((reminder.start - Date.now()) / 60000);
        const when =
            minutes > 0
                ? this.translate.instant('MIMET.REMIND.IN_MINUTES', {
                      minutes,
                  })
                : this.translate.instant('MIMET.REMIND.STARTED');
        const body = `${reminder.channelName} · ${reminderClock(reminder.start)} · ${when}`;
        try {
            if (
                'Notification' in window &&
                Notification.permission === 'granted'
            ) {
                const note = new Notification(reminder.title || body, {
                    body,
                    icon: reminder.logo,
                    tag: `${reminder.channelId}.${reminder.start}`,
                });
                note.onclick = () => {
                    window.focus();
                    this.zone.run(() => void this.open(reminder));
                    note.close();
                };
            }
        } catch {
            // The in-app message below is enough.
        }
        void this.snack
            .open(
                `🔔 ${reminder.title} · ${body}`,
                this.translate.instant('MIMET.REMIND.WATCH'),
                { duration: 90_000 }
            )
            .then((ref) =>
                ref?.onAction().subscribe(() => void this.open(reminder))
            );
    }

    async open(
        reminder: Pick<ProgramReminder, 'channelId' | 'channelName' | 'place'>
    ) {
        let playlistId = reminder.place;
        if (!playlistId) {
            const rows = (await firstValueFrom(
                this.playlists.getAllPlaylists()
            ).catch(() => [])) as Playlist[];
            playlistId = rows.find((p) => p.serverUrl && !p.macAddress)?._id;
        }
        if (!playlistId) return;
        await this.router.navigate(
            ['/workspace', 'xtreams', playlistId, 'live'],
            {
                state: {
                    openXtreamLiveItemId: Number(reminder.channelId),
                    openXtreamLivePlaylistId: playlistId,
                    openXtreamLiveTitle: reminder.channelName,
                },
            }
        );
    }
}
