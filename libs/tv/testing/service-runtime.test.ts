import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceRuntimeTooOld } from '@iptvnator/tv/data-access';

test('webOS 3 and 4 skip the provider service their Node 0.12 cannot load', () => {
    const tv = (chrome: string) =>
        `Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36 WebAppManager`;
    assert.equal(serviceRuntimeTooOld(tv('53.0.2785.34')), true);
    assert.equal(serviceRuntimeTooOld(tv('38.0.2125.122')), true);
    assert.equal(serviceRuntimeTooOld(tv('68.0.3440.106')), false);
    assert.equal(serviceRuntimeTooOld(tv('87.0.4280.88')), false);
    assert.equal(serviceRuntimeTooOld('Node.js/22'), false);
});
