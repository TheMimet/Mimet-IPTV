jest.mock('electron', () => ({ app: { getGPUInfo: jest.fn() } }));

import { app } from 'electron';
import {
    detectPictureBoost,
    pictureBoostFor,
    pictureBoostOptions,
} from './mimet-picture-boost';

describe('Mimet picture enhancement', () => {
    it.each([
        [
            'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x2504) Direct3D11 vs_5_0 ps_5_0, D3D11)',
            'mimet-upscale=nvidia',
        ],
        [
            'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
            'mimet-upscale=intel',
        ],
        [
            'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11)',
            'sharpen=0.4',
        ],
        ['ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)', 'sharpen=0.4'],
        ['ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', 'sharpen=0.4'],
        ['', 'sharpen=0.4'],
    ])('picks the way for %s', (renderer, line) => {
        expect(pictureBoostFor(renderer)[0]).toBe(line);
    });

    it('sharpens until the card is known', async () => {
        expect(pictureBoostOptions()).toContain('sharpen=0.4');
        jest.mocked(app.getGPUInfo).mockResolvedValue({
            auxAttributes: { glRenderer: 'NVIDIA GeForce RTX 4070' },
        });
        await detectPictureBoost();
        expect(pictureBoostOptions()).toContain('mimet-upscale=nvidia');
    });
});
