/**
 * Mimet: tells the open screens that reminders, hidden channels or wishes changed
 * (here or through the sync). Module-level listeners; no DOM needed.
 */
export type MimetListName = 'reminders' | 'hidden' | 'wishes';
const listeners: ((name: MimetListName) => void)[] = [];

export function onMimetListsChanged(
    listener: (name: MimetListName) => void
): () => void {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}

export function notifyMimetListsChanged(name: MimetListName) {
    listeners.slice().forEach((listener) => listener(name));
}
