/**
 * Generate every Mimet icon (desktop, web, LG TV, Android) from one drawing:
 * two red stage curtains drawn apart, which together form an M.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const root = new URL('../../', import.meta.url);
const icons = 'apps/web/src/assets/icons/';
const resources = 'tv-shell/android/app/src/main/res/';

const RED = '#E2231A';
const BLACK = '#141110';

const half =
    'M72 88H164Q196 178 256 214V330Q196 300 176 262Q190 350 172 424H72Z';
const mirror = (content) =>
    `${content}<g transform="matrix(-1 0 0 1 512 0)">${content}</g>`;
/** The hairline overlap keeps the two halves joined after antialiasing. */
const cloth = `${mirror(`<path d="${half}"/>`)}<path d="M255 213.4L256 214L257 213.4V329.5L256 330L255 329.5Z"/>`;
const swag = 'M134 88Q172 232 256 272';

/** Folds that are thinner than a pixel only blur the M, so they go first. */
function folds(size) {
    if (size < 32) return '';
    const [paths, width] =
        size < 96
            ? [[swag, 'M112 88V424'], 15]
            : [['M104 88V424', 'M136 200Q146 300 138 424', swag], 9];
    return `<g fill="none" stroke="${BLACK}" stroke-width="${width}" stroke-linejoin="round">${mirror(`<path d="${paths.join('')}"/>`)}</g>`;
}

/** scale: size of the M against the drawing; radius: corner of the tile. */
function artwork(size, { scale = 1, radius = 0.22, tile = true } = {}) {
    const offset = 256 * (1 - scale);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
${tile ? `<rect width="512" height="512" rx="${512 * radius}" fill="${BLACK}"/>` : ''}
<g transform="translate(${offset} ${offset}) scale(${scale})"><g fill="${RED}">${cloth}</g>${folds(size * scale)}</g></svg>`;
}

const png = (size, options) =>
    sharp(Buffer.from(artwork(size, options)))
        .png()
        .toBuffer();
const appIcon = (size) => png(size, { scale: size < 32 ? 1.16 : 1.06 });

async function save(path, data) {
    const target = new URL(path, root);
    await mkdir(new URL('.', target), { recursive: true });
    await writeFile(target, data);
}

async function ico(sizes) {
    const images = await Promise.all(sizes.map(appIcon));
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    images.forEach((image, index) => {
        const entry = 6 + 16 * index;
        header[entry] = header[entry + 1] = sizes[index] % 256;
        header.writeUInt16LE(1, entry + 4);
        header.writeUInt16LE(32, entry + 6);
        header.writeUInt32LE(image.length, entry + 8);
        header.writeUInt32LE(offset, entry + 12);
        offset += image.length;
    });
    return Buffer.concat([header, ...images]);
}

async function icns() {
    const types = {
        ic11: 32,
        ic12: 64,
        ic07: 128,
        ic13: 256,
        ic08: 256,
        ic14: 512,
        ic09: 512,
        ic10: 1024,
    };
    const chunk = (type, data) => {
        const head = Buffer.alloc(8);
        head.write(type, 'latin1');
        head.writeUInt32BE(data.length + 8, 4);
        return Buffer.concat([head, data]);
    };
    const chunks = await Promise.all(
        Object.entries(types).map(async ([type, size]) =>
            chunk(type, await appIcon(size))
        )
    );
    return chunk('icns', Buffer.concat(chunks));
}

// Desktop and web.
const appIcons = {
    'icon-16.png': 16,
    'icon-32.png': 32,
    'icon-48.png': 48,
    'icon-64.png': 64,
    'icon-128.png': 128,
    'icon-1024.png': 1024,
    'icon.png': 256,
    'icon-tv-256.png': 256,
    'favicon.png': 256,
    'favicon.256x256.png': 256,
    'favicon.512x512.png': 512,
    'android-chrome-192x192.png': 192,
    'android-chrome-512x512.png': 512,
};
for (const [name, size] of Object.entries(appIcons)) {
    await save(icons + name, await appIcon(size));
}
// Phones cut these to their own shape: full tile, M inside the safe circle.
for (const size of [192, 512]) {
    await save(
        `${icons}android-chrome-maskable-${size}x${size}.png`,
        await png(size, { radius: 0, scale: 0.8 })
    );
}
await save(
    `${icons}apple-touch-icon.png`,
    await png(180, { radius: 0, scale: 0.95 })
);
const favicon = await ico([16, 32, 48, 64, 128, 256]);
await save(`${icons}favicon.ico`, favicon);
await save(`${icons}favicon.icns`, await icns());
await save(
    'apps/remote-control-web/public/favicon.ico',
    await ico([16, 32, 48])
);

// LG TV.
await save('apps/tv/public/icon.png', await appIcon(80));
await save('apps/tv/public/large-icon.png', await appIcon(130));

// Android phone and TV.
const sizes = { mdpi: 80, hdpi: 120, xhdpi: 160, xxhdpi: 240, xxxhdpi: 320 };
for (const [density, size] of Object.entries(sizes)) {
    const dir = `${resources}mipmap-${density}/`;
    await save(`${dir}ic_launcher.png`, await appIcon(size));
    await save(
        `${dir}ic_launcher_round.png`,
        await png(size, { radius: 0.5, scale: 0.84 })
    );
}
await save(`${resources}drawable-nodpi/iptvnator_mark.png`, await appIcon(480));
// 108 dp layer at 4x density; launchers show at least its central 66 dp circle.
await save(
    `${resources}drawable-nodpi/iptvnator_launcher_foreground.png`,
    await png(432, { tile: false, scale: 0.62 })
);
const banner = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">
<rect width="320" height="180" fill="${BLACK}"/>
<g transform="translate(10 36)">${artwork(108, { tile: false, scale: 1.1 })}</g>
<text x="124" y="102" fill="${RED}" font-family="Inter, Arial, sans-serif" font-size="35" font-weight="900" letter-spacing="-1.7">MimetIPTV</text>
</svg>`;
await save(
    `${resources}drawable/banner.png`,
    await sharp(Buffer.from(banner)).png().toBuffer()
);
