import { inject, NgZone } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import { MimetMatchesService } from '@iptvnator/workspace/dashboard/data-access';
import {
    onSharedValue,
    readTeams,
    SYNC_SETTING_TEAMS,
    teamsDue,
    type Playlist,
} from '@iptvnator/shared/interfaces';

/** After the start screen has read what it needs. */
const START_MS = 60_000;
/** After a team was chosen. */
const SOON_MS = 8_000;
/** Whether a look is due is asked this often. */
const TICK_MS = 15 * 60_000;

/**
 * Mimet "Takımını takip et": reads the sports channels' guide a few times a
 * day while the app is open and sets reminders for the teams' matches.
 */
export class MimetTeamAlerts {
    private readonly zone = inject(NgZone);
    private readonly playlists = inject(PlaylistsService);
    private readonly matches = inject(MimetMatchesService);
    private timer?: ReturnType<typeof setTimeout>;
    private running = false;

    start(): void {
        this.zone.runOutsideAngular(() => {
            this.plan(START_MS);
            onSharedValue(
                (key) => key === SYNC_SETTING_TEAMS && this.plan(SOON_MS)
            );
        });
    }

    private plan(delay: number): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.look(), delay);
    }

    async look(): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            if (
                !teamsDue(localStorage, Date.now()) ||
                !readTeams(localStorage).length
            )
                return;
            const rows = (await firstValueFrom(
                this.playlists.getAllPlaylists()
            )) as Playlist[];
            const source = rows.find((p) => p.serverUrl && !p.macAddress);
            if (source)
                // The service sets the reminders of what it finds.
                await this.matches.load(
                    source._id,
                    new AbortController().signal,
                    () => undefined
                );
        } catch {
            // Tried again at the next tick.
        } finally {
            this.running = false;
            this.plan(TICK_MS);
        }
    }
}
