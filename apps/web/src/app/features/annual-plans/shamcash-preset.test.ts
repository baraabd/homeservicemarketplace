import { describe, expect, it } from 'vitest';
import decode from 'jsqr';
import { PNG } from 'pngjs';
import { bamrakWallet } from './shamcash-preset';

describe('BAmrak wallet preset', () => {
  it('decodes the shipped PNG to the exact public receiving address', () => {
    const { recipientLabel, qrImageUrl } = bamrakWallet;
    const bytes = Buffer.from(qrImageUrl.split(',')[1], 'base64');
    expect(bytes.length).toBeLessThanOrEqual(48000);
    const { data, width, height } = PNG.sync.read(bytes);
    expect(width).toBe(height);
    const scanned = decode(new Uint8ClampedArray(data), width, height);
    expect(scanned?.data).toBe(recipientLabel);
    expect(recipientLabel).toBe('8c1998911c6f88f31bfc619dc26f246a');
  });
});
