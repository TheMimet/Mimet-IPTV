import {
    LiveBackupChain,
    liveBackupCandidates,
} from './xtream-live-backup';

const channel = (xtream_id: number, name: string) => ({ xtream_id, name });

describe('live backup streams', () => {
    const channels = [
        channel(1, 'TR: Örnek Haber HD'),
        channel(2, 'Örnek Haber FHD'),
        channel(3, 'Ornek Haber (Yedek)'),
        channel(4, 'Örnek Spor HD'),
        channel(5, 'Örnek Haber +1'),
    ];

    it('finds other streams of the same channel, never the failed one', () => {
        expect(
            liveBackupCandidates(channels[0], channels, new Set()).map(
                (item) => item.xtream_id
            )
        ).toEqual([2, 3]);
    });

    it('walks the chain once and stops after three backups', () => {
        const many = [
            channel(10, 'Kanal A HD'),
            channel(11, 'Kanal A SD'),
            channel(12, 'Kanal A FHD'),
            channel(13, 'Kanal A 4K'),
            channel(14, 'Kanal A HEVC'),
        ];
        const chain = new LiveBackupChain();
        let failed = many[0];
        const picked: number[] = [];
        for (let step = 0; step < 6; step++) {
            const next = chain.next(failed, many, 1_000 + step);
            if (!next) break;
            picked.push(next.xtream_id);
            failed = next;
        }
        expect(picked).toEqual([11, 12, 13]);
    });

    it('starts a new chain for a different channel', () => {
        const chain = new LiveBackupChain();
        expect(chain.next(channels[0], channels, 0)?.xtream_id).toBe(2);
        expect(chain.next(channels[3], channels, 10)).toBeNull();
    });
});
