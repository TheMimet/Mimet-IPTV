import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TitleIndex } from '@iptvnator/tv/data-access';
import { catalogTitleMatcher } from '@iptvnator/tv/util';

const signal = () => new AbortController().signal;

test('a spoken title meets the capitals and plain letters of the provider', async () => {
    const names = ['TR | KAPICI', 'Kapıcı 2', 'Yesil Vadi', 'Başka Film'];
    const index = new TitleIndex(
        'src',
        async () => ['1'],
        async () => names.map((name, i) => ({ stream_id: i + 1, name }))
    );
    const found = async (query: string) =>
        (await index.search('live', query, signal())).map((row) => row.name);
    for (const query of ['kapıcı', 'KAPICI', 'Kapici'])
        assert.deepEqual(await found(query), ['TR | KAPICI', 'Kapıcı 2']);
    assert.deepEqual(await found('Yeşil Vadi'), ['Yesil Vadi']);
    assert.equal(catalogTitleMatcher('kapıcı')('KAPICI'), true);
    assert.equal(catalogTitleMatcher('kapıcı')('Başka Film'), false);
});
