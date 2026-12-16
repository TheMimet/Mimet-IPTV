import { DestroyRef, inject, signal } from '@angular/core';
import {
    notifyMimetListsChanged,
    onMimetListsChanged,
    readHidden,
    withHiddenChannel,
    writeHidden,
} from '@iptvnator/shared/interfaces';

/**
 * Mimet: channels hidden from the live list ("Kanalı gizle"). Kept per
 * playlist in localStorage and shared with the TV and phone by the watch
 * sync. "Gizlenenleri göster" lists them again, dimmed, to bring one back.
 */
export class MimetHiddenChannels {
    private readonly revision = signal(0);
    readonly showHidden = signal(false);

    constructor() {
        const off = onMimetListsChanged((name) => {
            if (name === 'hidden') this.revision.update((n) => n + 1);
        });
        inject(DestroyRef).onDestroy(off);
    }

    ids(playlistId: string | undefined): Set<string> {
        this.revision();
        if (!playlistId) return new Set();
        return new Set(readHidden(window.localStorage, playlistId).channels);
    }

    isHidden(playlistId: string | undefined, xtreamId: unknown): boolean {
        return this.ids(playlistId).has(String(xtreamId));
    }

    filter<T extends { xtream_id: number }>(
        items: T[],
        playlistId: string | undefined
    ): T[] {
        const hidden = this.ids(playlistId);
        if (!hidden.size || this.showHidden()) return items;
        return items.filter((item) => !hidden.has(String(item.xtream_id)));
    }

    toggle(playlistId: string | undefined, xtreamId: unknown): void {
        if (!playlistId) return;
        const id = String(xtreamId);
        const current = readHidden(window.localStorage, playlistId);
        const hide = current.channels.indexOf(id) < 0;
        writeHidden(
            window.localStorage,
            playlistId,
            withHiddenChannel(current, id, hide)
        );
        notifyMimetListsChanged('hidden');
    }
}
