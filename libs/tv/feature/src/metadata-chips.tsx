import { detailChips, type Media } from '@iptvnator/tv/util';
import { criticScoreChips, useCriticScores } from './critic-scores';

export function MetadataChips({
    item,
    metadataLoading = false,
}: {
    item: Media;
    metadataLoading?: boolean;
}) {
    const chips = detailChips(item);
    const scores = criticScoreChips(useCriticScores(item, metadataLoading));
    if (!chips.length && !scores.length) return null;
    return (
        <ul class="metadata-chips" aria-label="Title information">
            {chips.map(({ label, value }) => (
                <li key={`${label}:${value}`} aria-label={`${label}: ${value}`}>
                    {value}
                </li>
            ))}
            {scores}
        </ul>
    );
}
