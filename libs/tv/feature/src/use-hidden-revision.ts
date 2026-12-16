import { useEffect, useState } from 'preact/hooks';
import { onHiddenChange } from './hidden-content';

/** Changes whenever a category or channel is hidden or shown again. */
export function useHiddenRevision() {
    const [revision, setRevision] = useState(0);
    useEffect(() => onHiddenChange(() => setRevision((n) => n + 1)), []);
    return revision;
}
