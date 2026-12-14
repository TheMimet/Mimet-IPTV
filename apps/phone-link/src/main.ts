import {
    detectProviderImportCandidates,
    formatPhoneLinkCode,
    normalizePhoneLinkCode,
    phoneLinkKeys,
    PhoneLinkSource,
    PHONE_LINK_RELAY,
    pollPhoneLink,
    publishPhoneLink,
    sealPhoneLink,
} from '@iptvnator/shared/interfaces';

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    document.getElementById(id) as T;
const REMEMBER_KEY = 'mimet-link-last';
const ACK_WAIT_MS = 5 * 60 * 1000;
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
/** Tests point the page at a local relay; the public page never can. */
const relay =
    (local && new URLSearchParams(location.search).get('relay')) ||
    PHONE_LINK_RELAY;

let tab: 'xtream' | 'paste' = 'xtream';
let sending = false;

function setTab(next: typeof tab) {
    tab = next;
    $('tab-xtream').setAttribute('aria-selected', String(next === 'xtream'));
    $('tab-paste').setAttribute('aria-selected', String(next === 'paste'));
    $('panel-xtream').hidden = next !== 'xtream';
    $('panel-paste').hidden = next !== 'paste';
    showError('');
}

function showError(text: string) {
    $('error').textContent = text;
    $('error').hidden = !text;
}

function showStatus(title: string, text: string, ok = false) {
    const box = $('status');
    box.hidden = false;
    box.className = ok ? 'status ok' : 'status';
    $('status-title').textContent = title;
    $('status-text').textContent = text;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function withScheme(url: string): string {
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/** What the paste box holds, as a source, or a reason it is not one. */
function fromPaste(text: string): PhoneLinkSource | string {
    if (!text.trim()) return 'Linki veya mesajı yapıştır.';
    const candidates = detectProviderImportCandidates(text);
    const xtream = candidates.find((c) => c.kind === 'xtream');
    if (xtream?.serverUrl && xtream.username && xtream.password)
        return {
            provider: 'xtream',
            name: xtream.suggestedTitle || '',
            url: xtream.serverUrl,
            username: xtream.username,
            password: xtream.password,
        };
    const m3u = candidates.find((c) => c.kind === 'm3u-url');
    if (m3u?.url)
        return {
            provider: 'm3u',
            name: m3u.suggestedTitle || '',
            url: m3u.url,
        };
    return 'Bu metinde bir IPTV linki bulunamadı.';
}

function describe(source: PhoneLinkSource): string {
    const host = source.url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
    return source.provider === 'xtream'
        ? `Bulundu: ${host} · kullanıcı ${source.username}`
        : `Bulundu: M3U listesi · ${host}`;
}

function readSource(): PhoneLinkSource | string {
    const name = $('name').value.trim();
    if (tab === 'paste') {
        const found = fromPaste($<HTMLTextAreaElement>('paste').value);
        if (typeof found === 'string') return found;
        return { ...found, name: name || found.name };
    }
    const url = $('url').value.trim();
    const username = $('username').value.trim();
    const password = $('password').value.trim();
    if (!url) return 'Sunucu adresini yaz.';
    if (/get\.php|player_api\.php/i.test(url)) {
        const found = fromPaste(url);
        if (typeof found !== 'string')
            return { ...found, name: name || found.name };
    }
    if (!username || !password) return 'Kullanıcı adı ve şifreyi yaz.';
    const full = withScheme(url).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(full)) return 'Sunucu adresi geçersiz.';
    return {
        provider: 'xtream',
        name: name || full.replace(/^https?:\/\//i, '').split(/[:/]/)[0],
        url: full,
        username,
        password,
    };
}

function remember() {
    try {
        if (!$('remember').checked) {
            localStorage.removeItem(REMEMBER_KEY);
            return;
        }
        localStorage.setItem(
            REMEMBER_KEY,
            JSON.stringify({
                tab,
                url: $('url').value,
                username: $('username').value,
                password: $('password').value,
                name: $('name').value,
                paste: $<HTMLTextAreaElement>('paste').value,
            })
        );
    } catch {
        // private mode: nothing to remember
    }
}

function restore() {
    try {
        const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null');
        if (!saved) return;
        for (const key of ['url', 'username', 'password', 'name'])
            if (typeof saved[key] === 'string') $(key).value = saved[key];
        if (typeof saved.paste === 'string')
            $<HTMLTextAreaElement>('paste').value = saved.paste;
        if (saved.tab === 'paste') setTab('paste');
    } catch {
        // ignore a broken entry
    }
}

/** `sentAt` is the relay's clock: phones and the relay can disagree by minutes. */
async function waitForAnswer(ackTopic: string, sentAt: string) {
    const until = Date.now() + ACK_WAIT_MS;
    let since = sentAt;
    while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        try {
            const messages = await pollPhoneLink(ackTopic, since, relay);
            if (messages.length) since = messages[messages.length - 1].id;
            const answer = messages.map((m) => m.message).pop();
            if (answer === 'saved')
                return showStatus(
                    'Eklendi ✓',
                    'Liste uygulamaya eklendi. İyi seyirler!',
                    true
                );
            if (answer === 'received')
                return showStatus(
                    'Ekrana ulaştı ✓',
                    'Bilgiler uygulamadaki forma yazıldı. Orada “Ekle”ye basman yeterli.',
                    true
                );
            if (answer === 'rejected')
                return showStatus(
                    'Ekranda reddedildi',
                    'Bilgileri kontrol edip tekrar gönderebilirsin.'
                );
            if (answer === 'cancelled')
                return showStatus(
                    'Ekrandaki kurulum kapatıldı',
                    'Uygulamada yeni bir kod açıp tekrar gönder.'
                );
        } catch {
            // keep waiting; the relay may be briefly unreachable
        }
    }
    showStatus(
        'Gönderildi',
        'Ekrandan bir cevap gelmedi. Kod doğruysa uygulamada onaylaman yeterli.'
    );
}

async function send(event: Event) {
    event.preventDefault();
    if (sending) return;
    showError('');
    const code = normalizePhoneLinkCode($('code').value);
    if (!code) {
        showError('Ekrandaki 8 haneli kodu yaz (ör. ABCD-EFGH).');
        $('code').focus();
        return;
    }
    const source = readSource();
    if (typeof source === 'string') {
        showError(source);
        return;
    }
    sending = true;
    $<HTMLButtonElement>('send').disabled = true;
    showStatus('Gönderiliyor…', 'Bilgiler şifreleniyor ve ekrana yollanıyor.');
    try {
        const keys = phoneLinkKeys(code);
        const sentAt = await publishPhoneLink(
            keys.topic,
            sealPhoneLink(keys.key, { v: 1, source }),
            relay
        );
        remember();
        showStatus(
            'Gönderildi ✓',
            'Şimdi ekrana bak: TV’de “Kaynağı ekle”ye bas. Bu sayfa sonucu bekliyor…'
        );
        await waitForAnswer(keys.ackTopic, sentAt ? String(sentAt) : '1m');
    } catch {
        showStatus(
            'Gönderilemedi',
            'İnternet bağlantını kontrol edip tekrar dene.'
        );
    } finally {
        sending = false;
        $<HTMLButtonElement>('send').disabled = false;
    }
}

function init() {
    const fromLink = normalizePhoneLinkCode(
        decodeURIComponent(location.hash.slice(1))
    );
    if (fromLink) {
        $('code').value = formatPhoneLinkCode(fromLink);
        $('code-hint').textContent =
            'Kod QR’dan geldi. Sadece aşağıdaki bilgileri doldur.';
    }
    $('code').addEventListener('input', () => {
        const code = normalizePhoneLinkCode($('code').value);
        if (code) $('code').value = formatPhoneLinkCode(code);
    });
    $('tab-xtream').addEventListener('click', () => setTab('xtream'));
    $('tab-paste').addEventListener('click', () => setTab('paste'));
    $('show-password').addEventListener('click', () => {
        const input = $('password');
        input.type = input.type === 'password' ? 'text' : 'password';
        $('show-password').textContent =
            input.type === 'password' ? 'Göster' : 'Gizle';
    });
    $<HTMLTextAreaElement>('paste').addEventListener('input', () => {
        const found = fromPaste($<HTMLTextAreaElement>('paste').value);
        $('paste-result').textContent =
            typeof found === 'string' ? found : describe(found);
    });
    $<HTMLFormElement>('form').addEventListener('submit', send);
    restore();
}

init();
