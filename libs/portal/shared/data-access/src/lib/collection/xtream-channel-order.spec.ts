import {
    withXtreamChannelOrder,
    xtreamChannelOrder,
} from './xtream-channel-order';

const ORDER = [
    'm3u::m::http://a.test/1',
    'xtream::p::live:5',
    'xtream::p::movie:9',
    'xtream::p::7',
    'xtream::other::live:5',
];

describe('xtream channel order', () => {
    it('reads the live channels of one playlist', () => {
        expect(xtreamChannelOrder(ORDER, 'p')).toEqual(['5', '7']);
    });

    it('puts another order in without moving other sources', () => {
        const next = withXtreamChannelOrder(ORDER, 'p', ['7', '8', '5']);
        expect(next).toEqual([
            'm3u::m::http://a.test/1',
            'xtream::p::live:7',
            'xtream::p::movie:9',
            'xtream::p::live:8',
            'xtream::other::live:5',
            'xtream::p::live:5',
        ]);
        expect(xtreamChannelOrder(next, 'p')).toEqual(['7', '8', '5']);
    });
});
