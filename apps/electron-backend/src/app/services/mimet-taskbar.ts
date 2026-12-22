import {
    app,
    BrowserWindow,
    ipcMain,
    nativeImage,
    type NativeImage,
} from 'electron';
import {
    MIMET_OPEN,
    MIMET_OPEN_PENDING,
    MIMET_TASKBAR,
    MIMET_TASKBAR_ACTION,
    mimetOpenTarget,
    type MimetOpenTarget,
    type MimetTaskbarState,
} from '@iptvnator/shared/interfaces';
import App from '../app';

/**
 * Mimet on the Windows taskbar: play/pause and channel (or 30 second jump)
 * buttons under the window preview while something plays, and shortcuts in
 * the menu of a right click on the app's icon.
 */
const SIZE = 32;
type Glyph = 'back' | 'play' | 'pause' | 'forward';

/** Whether a pixel of a 32x32 white glyph is filled. */
export function glyphPixel(glyph: Glyph, x: number, y: number): boolean {
    if (y < 7 || y > 24) return false;
    if (glyph === 'pause') return (x >= 9 && x <= 13) || (x >= 18 && x <= 22);
    const column = glyph === 'back' ? SIZE - 1 - x : x;
    const spread = Math.abs(y - 15.5);
    if (glyph === 'play') return column >= 10 && column <= 25 - spread * 1.7;
    return (
        (column >= 7 && column <= 20 - spread * 1.45) ||
        (column >= 22 && column <= 25)
    );
}

const icons = new Map<Glyph, NativeImage>();

function icon(glyph: Glyph): NativeImage {
    const known = icons.get(glyph);
    if (known) return known;
    const pixels = Buffer.alloc(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++)
        for (let x = 0; x < SIZE; x++)
            if (glyphPixel(glyph, x, y))
                pixels.fill(255, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4);
    const image = nativeImage.createFromBitmap(pixels, {
        width: SIZE,
        height: SIZE,
        scaleFactor: 2,
    });
    icons.set(glyph, image);
    return image;
}

function turkish() {
    return !/^en/i.test(app.getLocale());
}

function send(channel: string, value: unknown) {
    const window = App.mainWindow;
    if (window && !window.isDestroyed())
        window.webContents.send(channel, value);
}

function showButtons(window: BrowserWindow, state: MimetTaskbarState | null) {
    if (!state) {
        window.setThumbarButtons([]);
        return;
    }
    const tr = turkish();
    const { live, playing } = state;
    const act = (action: string) => () => send(MIMET_TASKBAR_ACTION, action);
    const channel = (direction: 'up' | 'down') => () =>
        send('CHANNEL_CHANGE', { direction });
    window.setThumbarButtons([
        {
            icon: icon('back'),
            tooltip: live
                ? tr
                    ? 'Önceki kanal'
                    : 'Previous channel'
                : tr
                  ? '30 saniye geri'
                  : 'Back 30 seconds',
            click: live ? channel('up') : act('back'),
        },
        {
            icon: icon(playing ? 'pause' : 'play'),
            tooltip: playing
                ? tr
                    ? 'Duraklat'
                    : 'Pause'
                : tr
                  ? 'Oynat'
                  : 'Play',
            click: act('toggle'),
        },
        {
            icon: icon('forward'),
            tooltip: live
                ? tr
                    ? 'Sonraki kanal'
                    : 'Next channel'
                : tr
                  ? '30 saniye ileri'
                  : 'Forward 30 seconds',
            click: live ? channel('down') : act('forward'),
        },
    ]);
}

let pending: MimetOpenTarget | null = null;

/** A shortcut started the app or was used while it runs. */
export function openFromArguments(argv: string[]): void {
    const target = mimetOpenTarget(argv);
    if (!target) return;
    pending = target;
    send(MIMET_OPEN, target);
}

function setShortcuts() {
    const tr = turkish();
    const task = (target: MimetOpenTarget, title: string) => ({
        program: process.execPath,
        arguments: `--mimet-open=${target}`,
        iconPath: process.execPath,
        iconIndex: 0,
        title,
        description: title,
    });
    app.setUserTasks([
        task('favorites', tr ? 'Favoriler' : 'Favorites'),
        task('recent', tr ? 'Son izlenenler' : 'Recently watched'),
        task('search', tr ? 'Ara' : 'Search'),
        task('downloads', tr ? 'İndirilenler' : 'Downloads'),
    ]);
}

export function bootstrapMimetTaskbar(): void {
    openFromArguments(process.argv);
    ipcMain.handle(MIMET_OPEN_PENDING, () => {
        const target = pending;
        pending = null;
        return target;
    });
    ipcMain.handle(MIMET_TASKBAR, (event, state: MimetTaskbarState | null) => {
        const window = BrowserWindow.fromWebContents(event.sender);
        if (process.platform !== 'win32' || !window) return;
        showButtons(
            window,
            state ? { live: !!state.live, playing: !!state.playing } : null
        );
    });
    // Only an installed app: a development run would point at bare Electron.
    if (process.platform === 'win32' && app.isPackaged) setShortcuts();
}
