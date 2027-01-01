import assert from 'node:assert/strict';
import test from 'node:test';
import {
    awaitedWork,
    breather,
    launch,
    noteInput,
    pause,
    REST_MS,
} from '@iptvnator/tv/data-access';

const never = () => new AbortController().signal;
const rested = () => noteInput(Date.now() - REST_MS - 1);
/** Whether the next checks ask for a break, with no time passing. */
const asksForBreak = () => {
    const breathe = breather();
    let asked = false;
    for (let i = 0; i < 16; i++) asked = breathe() || asked;
    return asked;
};

test('background work stops while the remote is in use and goes on after', async (t) => {
    t.after(rested);
    noteInput();
    assert.ok(asksForBreak());
    const begun = Date.now();
    await pause(never());
    assert.ok(Date.now() - begun >= REST_MS - 20);
    assert.ok(!asksForBreak());
});

test('work the viewer waits for does not give way to keys', async (t) => {
    t.after(rested);
    noteInput();
    const begun = Date.now();
    await awaitedWork(async () => {
        assert.ok(!asksForBreak());
        await pause(never());
    });
    assert.ok(Date.now() - begun < REST_MS / 2);
    assert.ok(asksForBreak(), 'later background work gives way again');
});

test('behind the launch screen work runs at full speed', async (t) => {
    t.after(() => {
        launch.loading = false;
        rested();
    });
    launch.loading = true;
    noteInput();
    assert.ok(!asksForBreak());
    const begun = Date.now();
    await pause(never());
    assert.ok(Date.now() - begun < REST_MS / 2);
});

test('a cancelled pause ends at once, also while keys are pressed', async (t) => {
    t.after(rested);
    noteInput();
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(pause(abort.signal), { name: 'AbortError' });
});
