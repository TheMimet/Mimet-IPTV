import { Location } from '@angular/common';
import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services';
import {
    nextRect,
    padActions,
    PadPresses,
    type ArrowDirection,
    type PadAction,
} from './mimet-big-screen-nav';

const BODY_CLASS = 'mimet-big-screen';
const ARROWS: Readonly<Record<string, ArrowDirection>> = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
};
const ARROW_KEYS: Readonly<Record<ArrowDirection, string>> = {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    up: 'ArrowUp',
    down: 'ArrowDown',
};
const KEY_CODES: Readonly<Record<string, number>> = {
    Escape: 27,
    ' ': 32,
    PageUp: 33,
    PageDown: 34,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
};
const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex="0"]';
/** The page next to the side bar. */
const CONTENT = 'main';
const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]';

/**
 * Mimet: the app from the sofa. The window goes full screen and larger, the
 * arrow keys walk over the page, and a gamepad does the same. While a player
 * is full screen its own keys stay as they are.
 */
export class MimetBigScreen {
    private readonly location = inject(Location);
    private readonly snack = inject(LazySnackBar);
    private readonly translate = inject(TranslateService);
    private readonly presses = new PadPresses();
    private on = false;
    private polling = false;

    constructor(private readonly window: Window) {
        // On the window: every control has had its chance at the key by then.
        window.addEventListener('keydown', (event) => this.onKey(event));
        window.addEventListener('gamepadconnected', () => this.poll());
        this.poll();
    }

    toggle(): void {
        this.on = !this.on;
        const { document, electron } = this.window;
        document.body.classList.toggle(BODY_CLASS, this.on);
        if (electron?.mimetBigScreen)
            void electron.mimetBigScreen(this.on).catch(() => undefined);
        else if (this.on)
            void document.documentElement
                .requestFullscreen?.()
                .catch(() => undefined);
        else if (document.fullscreenElement)
            void document.exitFullscreen().catch(() => undefined);
        if (this.on) this.focusFirst();
        void this.snack.open(
            this.translate.instant(
                this.on ? 'MIMET.BIG_SCREEN.ON' : 'MIMET.BIG_SCREEN.OFF'
            ),
            undefined,
            { duration: 4000 }
        );
    }

    /** A player covers the page: the keys are its own. */
    private playerFullscreen(): boolean {
        const { document } = this.window;
        const element = document.fullscreenElement;
        return !!element && element !== document.documentElement;
    }

    private onKey(event: KeyboardEvent): void {
        if (event.key === 'F10' && !event.repeat) {
            event.preventDefault();
            this.toggle();
            return;
        }
        const direction = ARROWS[event.key];
        if (
            !this.on ||
            !direction ||
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            this.playerFullscreen()
        )
            return;
        const target = event.target as Element | null;
        const field = target?.matches?.(TEXT_FIELD);
        // In a text field, left and right move the cursor.
        if (field && (direction === 'left' || direction === 'right')) return;
        if (this.move(direction)) event.preventDefault();
    }

    /** An open dialog or menu keeps the focus inside. */
    private scope(): ParentNode {
        const { document } = this.window;
        const overlays = document.querySelectorAll(
            '.cdk-overlay-container .cdk-overlay-pane:has(button, a, input)'
        );
        const top = overlays[overlays.length - 1];
        return document.querySelector('.cdk-overlay-backdrop') && top
            ? top
            : document;
    }

    private targets(except?: Element | null): HTMLElement[] {
        return [
            ...this.scope().querySelectorAll<HTMLElement>(FOCUSABLE),
        ].filter(
            (element) =>
                element !== except &&
                !element.closest('[inert], [aria-hidden="true"]') &&
                element.checkVisibility({
                    checkOpacity: true,
                    checkVisibilityCSS: true,
                }) &&
                element.offsetWidth > 0
        );
    }

    private focusFirst(): void {
        const height = this.window.innerHeight;
        const targets = this.targets();
        const content = targets.filter(
            (element) =>
                element.closest(CONTENT) && !element.closest('header, nav')
        );
        const first = (content.length ? content : targets).find((element) => {
            const { top, bottom } = element.getBoundingClientRect();
            return top >= 0 && bottom <= height;
        });
        (first ?? targets[0])?.focus();
    }

    private move(direction: ArrowDirection): boolean {
        const active = this.window.document.activeElement;
        if (
            !(active instanceof HTMLElement) ||
            active === this.window.document.body ||
            !active.checkVisibility()
        ) {
            this.focusFirst();
            return true;
        }
        const targets = this.targets(active).filter(
            (element) => !active.contains(element)
        );
        // Stay in the page or in the side bar while there is somewhere to go.
        const region = active.closest(CONTENT);
        const next =
            this.nearest(
                active,
                targets.filter(
                    (element) => element.closest(CONTENT) === region
                ),
                direction
            ) ??
            (region && direction === 'down'
                ? undefined
                : this.nearest(active, targets, direction, true));
        if (!next) return false;
        next.focus({ preventScroll: true });
        next.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior: 'smooth',
        });
        return true;
    }

    private nearest(
        from: HTMLElement,
        targets: HTMLElement[],
        direction: ArrowDirection,
        anyRow = false
    ): HTMLElement | undefined {
        return targets[
            nextRect(
                from.getBoundingClientRect(),
                targets.map((element) => element.getBoundingClientRect()),
                direction,
                anyRow
            )
        ];
    }

    // ── Gamepad ─────────────────────────────────────────────────────────

    /** Runs only while a gamepad is connected. */
    private poll(): void {
        if (this.polling) return;
        const step = () => {
            const pads = (this.window.navigator.getGamepads?.() ?? []).filter(
                (pad): pad is Gamepad => !!pad?.connected
            );
            if (pads.length === 0) {
                this.polling = false;
                return;
            }
            if (this.window.document.hasFocus()) {
                const held = pads.flatMap((pad) => padActions(pad));
                for (const action of this.presses.next(
                    [...new Set(held)],
                    performance.now()
                ))
                    this.press(action);
            }
            this.window.requestAnimationFrame(step);
        };
        this.polling = true;
        step();
    }

    private press(action: PadAction): void {
        if (action === 'mode') return this.toggle();
        if (!this.on) return;
        switch (action) {
            case 'select':
                if (this.playerFullscreen()) this.key(' ');
                else this.click();
                break;
            case 'back':
                this.back();
                break;
            case 'play':
                this.key(' ', this.window.document.body);
                break;
            case 'channel-up':
                this.key('PageUp');
                break;
            case 'channel-down':
                this.key('PageDown');
                break;
            default:
                this.key(ARROW_KEYS[action]);
        }
    }

    private click(): void {
        const active = this.window.document.activeElement;
        if (
            active instanceof HTMLElement &&
            active !== this.window.document.body
        )
            active.click();
        else this.focusFirst();
    }

    private back(): void {
        const { document } = this.window;
        if (this.playerFullscreen())
            void document.exitFullscreen().catch(() => undefined);
        else if (document.querySelector('.cdk-overlay-backdrop'))
            this.key('Escape');
        else this.location.back();
    }

    private key(key: string, target?: Element): void {
        const { document } = this.window;
        const event = new KeyboardEvent('keydown', {
            key,
            code: key === ' ' ? 'Space' : key,
            bubbles: true,
            cancelable: true,
        });
        // Dialogs and menus still read the old field, which a made event lacks.
        Object.defineProperty(event, 'keyCode', { value: KEY_CODES[key] ?? 0 });
        (target ?? document.activeElement ?? document.body).dispatchEvent(
            event
        );
    }
}
