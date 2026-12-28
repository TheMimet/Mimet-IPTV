import { ipcMain, screen } from 'electron';
import {
    MIMET_BIG_SCREEN,
    MIMET_MINI_PLAYER,
    MIMET_NIGHT_MODE,
    MIMET_PICTURE_BOOST,
    MIMET_RECORDING_ANSWER,
    MIMET_RECORDING_ASK,
    MIMET_RECORDING_CANCEL,
    MIMET_RECORDING_LIST,
    MIMET_RECORDING_SCHEDULE,
    MIMET_RECORDING_STOP,
    MIMET_RECORDING_WEEKLY,
    type MimetScheduledRecording,
} from '@iptvnator/shared/interfaces';
import App from '../app';
import { mimetScheduledRecordings } from '../services/mimet-scheduled-recordings';
import { detectPictureBoost } from '../services/mimet-picture-boost';
import { setBigScreenZoom } from '../services/window-zoom-level';
import { bootstrapMimetTaskbar } from '../services/mimet-taskbar';
import {
    MIMET_NIGHT_MODE as NIGHT_MODE_KEY,
    MIMET_PICTURE_BOOST as PICTURE_BOOST_KEY,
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
    bootstrapMimetTaskbar();
    ipcMain.handle(
        MIMET_RECORDING_SCHEDULE,
        (_e, item: MimetScheduledRecording) =>
            mimetScheduledRecordings.add(item)
    );
    ipcMain.handle(MIMET_RECORDING_CANCEL, (_e, id: string) =>
        mimetScheduledRecordings.cancel(String(id))
    );
    ipcMain.handle(MIMET_RECORDING_WEEKLY, (_e, id: string, weekly: boolean) =>
        mimetScheduledRecordings.setWeekly(String(id), !!weekly)
    );
    mimetScheduledRecordings.ask = (request) => {
        const window = App.mainWindow;
        if (!window || window.isDestroyed()) return false;
        window.webContents.send(MIMET_RECORDING_ASK, request);
        return true;
    };
    ipcMain.handle(MIMET_RECORDING_ANSWER, (_e, id: string, allowed: boolean) =>
        mimetScheduledRecordings.answer(String(id), allowed === true)
    );
    ipcMain.handle(MIMET_RECORDING_STOP, (_e, id: string) =>
        mimetScheduledRecordings.stop(String(id))
    );
    ipcMain.handle(MIMET_RECORDING_LIST, () => mimetScheduledRecordings.list());
    ipcMain.handle(MIMET_BIG_SCREEN, (_e, on: boolean) => {
        const window = App.mainWindow;
        if (!window || window.isDestroyed()) return 0;
        if (window.isFullScreen() !== !!on) window.setFullScreen(!!on);
        return setBigScreenZoom(!!on);
    });
    ipcMain.handle(MIMET_MINI_PLAYER, (_e, on: boolean) => setMiniPlayer(!!on));
    ipcMain.handle(MIMET_NIGHT_MODE, (_e, on?: boolean) => {
        if (typeof on === 'boolean') store.set(NIGHT_MODE_KEY, on);
        return store.get(NIGHT_MODE_KEY, false) === true;
    });
    ipcMain.handle(MIMET_PICTURE_BOOST, async (_e, on?: boolean) => {
        if (typeof on === 'boolean') {
            if (on) await detectPictureBoost();
            store.set(PICTURE_BOOST_KEY, on);
        }
        return store.get(PICTURE_BOOST_KEY, false) === true;
    });
    if (store.get(PICTURE_BOOST_KEY, false) === true) void detectPictureBoost();
    // Recordings due while the app was closed start once it runs again.
    setTimeout(() => mimetScheduledRecordings.start(), 15_000);
}

export function shutdownMimetEvents() {
    mimetScheduledRecordings.shutdown();
}
