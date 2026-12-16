import { useEffect, useState } from 'preact/hooks';
import {
    isHiddenCategory,
    type HiddenKind,
} from '@iptvnator/shared/interfaces';
import {
    allCategories,
    hiddenChannelNames,
    hiddenOf,
    hideCategory,
    saveHidden,
} from './hidden-content';
import { withHiddenChannel } from '@iptvnator/shared/interfaces';
import { useHiddenRevision } from './use-hidden-revision';
import type { TvModel } from './use-tv';

const KINDS: [HiddenKind, string][] = [
    ['live', 'Canlı TV'],
    ['movie', 'Filmler'],
    ['series', 'Diziler'],
];

/**
 * Mimet: Settings › Gizlenenler. Every category of the active source with
 * a mark; OK hides it or shows it again. Hidden channels come back here too.
 * Changes reach the PC and phone through the watch sync.
 */
export function HiddenSettings({ tv }: { tv: TvModel }) {
    const [kind, setKind] = useState<HiddenKind>('live');
    const [categories, setCategories] = useState<
        { id: string; name: string }[] | null
    >(null);
    const [error, setError] = useState('');
    useHiddenRevision();
    const sourceId = tv.data.activeId;
    const client = tv.guideClient;
    useEffect(() => {
        setCategories(null);
        setError('');
        if (!client) return;
        const abort = new AbortController();
        allCategories(client, kind, abort.signal)
            .then((list) => !abort.signal.aborted && setCategories(list))
            .catch(() => {
                if (!abort.signal.aborted)
                    setError('Kategoriler alınamadı. Bağlantıyı kontrol edin.');
            });
        return () => abort.abort();
    }, [client, kind, sourceId]);
    if (!sourceId) return <p class="muted">Önce bir kaynak ekleyin.</p>;
    const hidden = hiddenOf(sourceId);
    const known: Record<string, true> = {};
    (categories ?? []).forEach((c) => (known[c.id] = true));
    // Hidden ones a provider without a full list did not name.
    const list = (categories ?? []).concat(
        hidden.categories[kind]
            .filter((id) => !known[id])
            .map((id) => ({ id, name: `Kategori ${id}` }))
    );
    const names = hiddenChannelNames(sourceId);
    const fail = (ok: boolean) =>
        ok ? undefined : tv.setError('Kaydedilemedi. TV hafızası dolu.');
    return (
        <>
            <h2>Gizlenen kategoriler ve kanallar</h2>
            <p class="muted">
                İşaretli olanlar listelerde görünmez. Telefonda ve PC’de
                gizlediklerin de buraya gelir.
            </p>
            <div class="hidden-kinds" data-tv-horizontal>
                {KINDS.map(([id, label]) => (
                    <button
                        key={id}
                        data-focus={`hidden-kind-${id}`}
                        aria-pressed={kind === id}
                        onClick={() => setKind(id)}
                    >
                        {label} ({hidden.categories[id].length})
                    </button>
                ))}
            </div>
            {!client ? (
                <p class="muted">Kaynak bağlanınca kategoriler burada görünür.</p>
            ) : error ? (
                <p role="alert">{error}</p>
            ) : !categories ? (
                <p class="muted">Kategoriler yükleniyor…</p>
            ) : (
                <div class="hidden-list">
                    {list.map((category) => {
                        const off = isHiddenCategory(hidden, kind, category.id);
                        return (
                            <button
                                key={category.id}
                                class={off ? 'is-hidden' : ''}
                                aria-pressed={off}
                                data-focus={`hidden-cat-${kind}-${category.id}`}
                                onClick={() =>
                                    fail(
                                        hideCategory(
                                            sourceId,
                                            kind,
                                            category.id,
                                            !off
                                        )
                                    )
                                }
                            >
                                <span aria-hidden="true">{off ? '×' : '✓'}</span>{' '}
                                <strong>{category.name}</strong>
                                <small>{off ? 'Gizli' : 'Görünüyor'}</small>
                            </button>
                        );
                    })}
                </div>
            )}
            <h3>Gizli kanallar ({hidden.channels.length})</h3>
            {!hidden.channels.length ? (
                <p class="muted">
                    Canlı TV’de “× Gizle” ile kanal gizleyebilirsin.
                </p>
            ) : (
                <div class="hidden-list">
                    {hidden.channels.map((id) => (
                        <button
                            key={id}
                            class="is-hidden"
                            data-focus={`hidden-channel-${id}`}
                            onClick={() =>
                                fail(
                                    saveHidden(
                                        sourceId,
                                        withHiddenChannel(hiddenOf(sourceId), id, false)
                                    )
                                )
                            }
                        >
                            <span aria-hidden="true">×</span> {names[id] || `Kanal ${id}`}
                            <small>OK: tekrar göster</small>
                        </button>
                    ))}
                </div>
            )}
        </>
    );
}
