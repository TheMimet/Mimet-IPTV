import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openWhileFocused } from '@iptvnator/tv/feature';

test('the wide menu gives way when the pointer moves onto the page', () => {
    const { window } = new JSDOM(
        '<aside><button>Menu</button></aside><main><button>Film</button></main>'
    );
    const before = globalThis.document;
    Object.assign(globalThis, { document: window.document });
    try {
        const [menu, film] = window.document.querySelectorAll('button');
        const aside = window.document.querySelector('aside') as HTMLElement;
        const open = () => aside.classList.contains('nav-open');
        const point = (target: Element, clientX: number) =>
            target.dispatchEvent(
                new window.MouseEvent('mousemove', { clientX, bubbles: true })
            );
        openWhileFocused(aside);
        menu.focus();
        assert.equal(open(), true);
        point(film, 900);
        assert.equal(open(), false, 'the first posters are free');
        point(menu, 900);
        assert.equal(open(), false, 'a repeated position is no movement');
        menu.dispatchEvent(
            new window.KeyboardEvent('keydown', { key: 'Down', bubbles: true })
        );
        assert.equal(open(), true, 'the arrow keys bring it back');
        film.focus();
        assert.equal(open(), false);
    } finally {
        Object.assign(globalThis, { document: before });
    }
});
