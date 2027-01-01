import { useEffect, useRef } from 'preact/hooks';
import { sizedArtwork } from '@iptvnator/tv/util';

/** A poster that failed is asked for once more after this long. */
const RETRY_MS = 15_000;
/**
 * A picture the server never sends is given up: it would keep one of the six
 * connections the browser opens per server, which the lists need too.
 */
const GIVE_UP_MS = 20_000;

/**
 * Mimet: a card's picture. One that fails is tried at its original address
 * (TMDB does not keep every size) and, when the TV's network dropped, once
 * more a little later; until then the card's own symbol shows. It used to
 * stay blank for the whole visit after a single failure.
 */
export function Artwork({
    src,
    width,
}: {
    src: string;
    width: 185 | 342 | 780 | 1280;
}) {
    const sized = sizedArtwork(src, width);
    const picture = useRef<HTMLImageElement>(null);
    useEffect(() => {
        const timer = setTimeout(() => {
            const image = picture.current;
            if (!image || image.complete) return;
            image.style.display = 'none';
            image.removeAttribute('src');
        }, GIVE_UP_MS);
        return () => clearTimeout(timer);
    }, [src]);
    return (
        <img
            key={src}
            ref={picture}
            src={sized}
            alt=""
            loading="lazy"
            onLoad={(event) => {
                event.currentTarget.style.display = '';
            }}
            onError={(event) => {
                const image = event.currentTarget;
                image.style.display = 'none';
                const tried = Number(image.getAttribute('data-tried')) || 0;
                image.setAttribute('data-tried', String(tried + 1));
                if (tried === 0 && sized !== src) image.src = src;
                else if (tried < 2) {
                    image.setAttribute('data-tried', '2');
                    setTimeout(() => {
                        if (!image.isConnected && !document.contains(image))
                            return;
                        image.removeAttribute('src');
                        image.src = src;
                    }, RETRY_MS);
                }
            }}
        />
    );
}
