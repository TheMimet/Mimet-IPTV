import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

class FakeVideo extends EventTarget {
    currentTime = 0;
    paused = true;
    seeking = false;
    say(name: string) {
        this.dispatchEvent(new Event(name));
    }
    plays(at: number) {
        this.paused = false;
        this.currentTime = at;
        this.say('timeupdate');
    }
}
const setup = async (t: TestContext) => {
    const { whenPlaying } = await import('@iptvnator/tv/feature');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const video = new FakeVideo();
    let runs = 0;
    const cancel = whenPlaying(
        video as unknown as HTMLVideoElement,
        1500,
        () => runs++
    );
    return { video, cancel, runs: () => runs };
};

test('a film that is still opening gets no second request', async (t) => {
    const { video, runs } = await setup(t);
    video.paused = false;
    video.say('playing');
    video.say('timeupdate');
    t.mock.timers.tick(17_000);
    assert.equal(runs(), 0);
    video.plays(0.2);
    t.mock.timers.tick(1499);
    assert.equal(runs(), 0);
    t.mock.timers.tick(1);
    assert.equal(runs(), 1);
    video.plays(5);
    t.mock.timers.tick(5000);
    assert.equal(runs(), 1);
});

test('a jump to the saved position starts the wait again', async (t) => {
    const { video, runs } = await setup(t);
    video.plays(0.2);
    t.mock.timers.tick(1000);
    video.seeking = true;
    video.say('seeking');
    video.say('timeupdate');
    t.mock.timers.tick(10_000);
    assert.equal(runs(), 0);
    video.seeking = false;
    video.plays(900);
    t.mock.timers.tick(1500);
    assert.equal(runs(), 1);
});

test('leaving the film calls it off', async (t) => {
    const { video, cancel, runs } = await setup(t);
    video.plays(1);
    cancel();
    t.mock.timers.tick(5000);
    video.plays(2);
    t.mock.timers.tick(5000);
    assert.equal(runs(), 0);
});
