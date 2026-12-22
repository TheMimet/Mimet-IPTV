import { mimetOpenTarget } from './mimet-desktop';

describe('taskbar shortcuts', () => {
    it('reads the page from the command line', () => {
        expect(mimetOpenTarget(['app.exe', '--mimet-open=recent'])).toBe(
            'recent'
        );
        expect(
            mimetOpenTarget(['app.exe', '--mimet-open=toString'])
        ).toBeNull();
        expect(mimetOpenTarget(['app.exe', 'list.m3u'])).toBeNull();
    });
});
