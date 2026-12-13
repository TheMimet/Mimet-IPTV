import { TR, TR_PATTERNS } from './tr-dictionary';

/**
 * Shows the TV interface in Turkish. The shared client renders English;
 * this observer rewrites interface texts and labels as they appear. Only
 * whole texts listed in the dictionary change, so channel and title names
 * from the provider stay as they are.
 */
const ATTRIBUTES = ['aria-label', 'placeholder', 'title'];

/**
 * Mimet: every poster title went through all patterns at each render, which
 * added to the owner's TV's stalls while Home filled. Answers are kept.
 */
const patternedTexts = new Map<string, string | undefined>();
function patterned(text: string): string | undefined {
    if (patternedTexts.has(text)) return patternedTexts.get(text);
    let value: string | undefined;
    for (const [pattern, replacement] of TR_PATTERNS)
        if (pattern.test(text)) {
            value = text.replace(pattern, replacement);
            break;
        }
    if (patternedTexts.size > 5000) patternedTexts.clear();
    patternedTexts.set(text, value);
    return value;
}
function translate(text: string): string | undefined {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    let value: string | undefined = TR[trimmed];
    if (value === undefined) value = patterned(trimmed);
    if (value === undefined || value === trimmed) return undefined;
    const start = text.indexOf(trimmed);
    return (
        text.slice(0, start) + value + text.slice(start + trimmed.length)
    );
}

function translateText(node: Text) {
    const parent = node.parentNode as Element | null;
    if (parent && /^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.nodeName)) return;
    const next = translate(node.data);
    if (next !== undefined) node.data = next;
}

function translateAttributes(element: Element) {
    for (const name of ATTRIBUTES) {
        const value = element.getAttribute(name);
        if (!value) continue;
        const next = translate(value);
        if (next !== undefined) element.setAttribute(name, next);
    }
}

function translateTree(root: Node) {
    if (root.nodeType === 3) {
        translateText(root as Text);
        return;
    }
    if (root.nodeType !== 1) return;
    translateAttributes(root as Element);
    const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 3) translateText(node as Text);
        else translateAttributes(node as Element);
    }
}

export function startTurkishUi(root: HTMLElement) {
    // Automated browser checks read the shared English interface.
    if (navigator.webdriver && !/[?&]lang=tr\b/.test(location.search)) return;
    document.documentElement.lang = 'tr';
    translateTree(root);
    new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === 'characterData')
                translateText(record.target as Text);
            else if (record.type === 'attributes')
                translateAttributes(record.target as Element);
            else
                for (let i = 0; i < record.addedNodes.length; i++)
                    translateTree(record.addedNodes[i]);
        }
    }).observe(root, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ATTRIBUTES,
    });
}
