import { useState } from 'preact/hooks';

/**
 * Mimet "Akıcı mod": the lightest screen for an old TV. Fewer rows on Home,
 * no large picture behind the page and no movement when focus changes.
 */
const KEY = 'mimet:smooth';
/** Rows on Home below "continue watching". */
export const SMOOTH_ROWS = 4;

export function smoothMode(): boolean {
    try {
        return window.localStorage.getItem(KEY) === '1';
    } catch {
        return false;
    }
}

export function SmoothModeSetting({ changed }: { changed: () => void }) {
    const [on, setOn] = useState(smoothMode);
    const toggle = () => {
        try {
            window.localStorage.setItem(KEY, on ? '0' : '1');
        } catch {
            return;
        }
        setOn(smoothMode());
        changed();
    };
    return (
        <div class="source-form smooth-mode">
            <h2>Akıcı mod</h2>
            <p class="muted">
                TV yavaşlıyorsa aç. Ana sayfada daha az satır olur, arkadaki
                büyük resim ve hareketler kapanır.
            </p>
            <button
                class="tv-toggle"
                aria-pressed={on}
                data-focus="settings:smooth:value"
                onClick={toggle}
            >
                {on ? '✓ Akıcı mod açık' : 'Akıcı modu aç'}
            </button>
        </div>
    );
}
