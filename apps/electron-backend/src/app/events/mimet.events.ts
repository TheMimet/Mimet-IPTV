import { ipcMain, screen } from 'electron';
import {
    MIMET_MINI_PLAYER,
    MIMET_NIGHT_MODE,
    MIMET_RECORDING_CANCEL,
    MIMET_RECORDING_LIST,
    MIMET_RECORDING_SCHEDULE,
    type MimetScheduledRecording,
} from '@iptvnator/shared/interfaces';
import App from '../app';
import { mimetScheduledRecordings } from '../services/mimet-scheduled-recordings';
import {
    MIMET_NIGHT_MODE as NIGHT_MODE_KEY,
    store,
} from '../services/store.service';

/**
 * Mimet desktop extras: scheduled recordings, the small corner window
 * (picture in picture for the embedded player, which draws natively and
 * cannot use the browser's PiP).
 */
const MINI_WIDTH = 480;
const MINI_HEIGHT = 270 + 64;
const MARGIN = 24;

let restore: {
    bounds: Electron.Rectangle;
    maximized: boolean;
    fullscreen: boolean;
} | null = null;

function setMiniPlayer(on: boolean): boolean {
    const window = App.mainWindow;
    if (!window || window.isDestroyed()) return false;
    if (on && !restore) {
        restore = {
            bounds: window.getBounds(),
            maximized: window.isMaximized(),
            fullscreen: window.isFullScreen(),
        };
        if (restore.fullscreen) window.setFullScreen(false);
        if (restore.maximized) window.unmaximize();
        const area = screen.getDisplayMatching(restore.bounds).workArea;
        window.setMinimumSize(320, 220);
        window.setBounds({
            x: area.x + area.width - MINI_WIDTH - MARGIN,
            y: area.y + area.height - MINI_HEIGHT - MARGIN,
            width: MINI_WIDTH,
            height: MINI_HEIGHT,
        });
        window.setAlwaysOnTop(true, 'floating');
        // Closing while small must not save the small bounds for next start.
        window.prependOnceListener('close', () => {
            if (restore && !window.isDestroyed()) {
                window.setBounds(restore.bounds);
            }
        });
        window.setVisibleOnAllWorkspaces?.(true);
        return true;
    }
    if (!on && restore) {
        const previous = restore;
        restore = null;
        window.setAlwaysOnTop(false);
        window.setVisibleOnAllWorkspaces?.(false);
        window.setMinimumSize(900, 600);
        window.setBounds(previous.bounds);
        if (previous.maximized) window.maximize();
        if (previous.fullscreen) window.setFullScreen(true);
        return false;
    }
    return !!restore;
}

export function bootstrapMimetEvents() {
    ipcMain.handle(MIMET_RECORDING_SCHEDULE, (_e, item: MimetScheduledRecording) =>
        mimetScheduledRecordings.add(item)
    );
    ipcMain.handle(MIMET_RECORDING_CANCEL, (_e, id: string) =>
        mimetScheduledRecordings.cancel(String(id))
    );
    ipcMain.handle(MIMET_RECORDING_LIST, () => mimetScheduledRecordings.list());
    ipcMain.handle(MIMET_MINI_PLAYER, (_e, on: boolean) =>
        setMiniPlayer(!!on)
    );
    ipcMain.handle(MIMET_NIGHT_MODE, (_e, on?: boolean) => {
        if (typeof on === 'boolean') store.set(NIGHT_MODE_KEY, on);
        return store.get(NIGHT_MODE_KEY, false) === true;
    });
    // Recordings due while the app was closed start once it runs again.
    setTimeout(() => mimetScheduledRecordings.start(), 15_000);
}

export function shutdownMimetEvents() {
    mimetScheduledRecordings.shutdown();
}
