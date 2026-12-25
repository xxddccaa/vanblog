import {
  detectSafeImageType,
  ImagePixelLimitError,
  MAX_WATERMARK_PIXELS,
  safeImageSize,
} from './safeImageSize';

describe('safeImageSize', () => {
  it('rejects vulnerable container formats before invoking image-size', () => {
    const icns = Buffer.concat([Buffer.from('icns'), Buffer.alloc(64)]);
    const heif = Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from('ftypheic'),
      Buffer.alloc(64),
    ]);

    expect(detectSafeImageType(icns)).toBeNull();
    expect(detectSafeImageType(heif)).toBeNull();
    expect(() => safeImageSize(icns)).toThrow('unsupported or unsafe image signature');
    expect(() => safeImageSize(heif)).toThrow('unsupported or unsafe image signature');
  });

  it('recognizes allowlisted image magic without trusting the extension', () => {
    expect(
      detectSafeImageType(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16)])),
    ).toBe('png');
    expect(detectSafeImageType(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(16)]))).toBe('gif');
  });

  it('parses allowlisted dimensions without invoking the vulnerable image-size package', () => {
    const png = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
    Buffer.from('IHDR').copy(png, 12);
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(360, 20);

    const gif = Buffer.alloc(12);
    Buffer.from('GIF89a').copy(gif);
    gif.writeUInt16LE(320, 6);
    gif.writeUInt16LE(200, 8);

    const webp = Buffer.alloc(30);
    Buffer.from('RIFF').copy(webp);
    Buffer.from('WEBP').copy(webp, 8);
    Buffer.from('VP8X').copy(webp, 12);
    webp[24] = 0xff;
    webp[25] = 0x01;
    webp[27] = 0x67;
    webp[28] = 0x01;

    expect(safeImageSize(png)).toEqual({ width: 640, height: 360, type: 'png' });
    expect(safeImageSize(gif)).toEqual({ width: 320, height: 200, type: 'gif' });
    expect(safeImageSize(webp)).toEqual({ width: 512, height: 360, type: 'webp' });
  });

  it('rejects truncated or zero-sized allowlisted files', () => {
    expect(() =>
      safeImageSize(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(8)])),
    ).toThrow('invalid png structure');

    const gif = Buffer.alloc(12);
    Buffer.from('GIF89a').copy(gif);
    expect(() => safeImageSize(gif)).toThrow('invalid image dimensions');
  });

  it('rejects images exceeding the configured pixel budget to prevent decompression bombs', () => {
    const hugePng = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(hugePng);
    Buffer.from('IHDR').copy(hugePng, 12);
    hugePng.writeUInt32BE(8000, 16);
    hugePng.writeUInt32BE(6000, 20);

    expect(() => safeImageSize(hugePng)).toThrow(ImagePixelLimitError);

    const midPng = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(midPng);
    Buffer.from('IHDR').copy(midPng, 12);
    midPng.writeUInt32BE(6000, 16);
    midPng.writeUInt32BE(5000, 20);

    expect(safeImageSize(midPng)).toEqual({ width: 6000, height: 5000, type: 'png' });
    expect(() => safeImageSize(midPng, { maxPixels: MAX_WATERMARK_PIXELS })).toThrow(
      ImagePixelLimitError,
    );

    const makeJpeg = (width: number, height: number) => {
      const buf = Buffer.alloc(16);
      buf[0] = 0xff;
      buf[1] = 0xd8;
      buf[2] = 0xff;
      buf[3] = 0xc0;
      buf.writeUInt16BE(7, 4);
      buf[6] = 8;
      buf.writeUInt16BE(height, 7);
      buf.writeUInt16BE(width, 9);
      return buf;
    };
    const makeWebpVp8x = (width: number, height: number) => {
      const buf = Buffer.alloc(30);
      Buffer.from('RIFF').copy(buf);
      Buffer.from('WEBP').copy(buf, 8);
      Buffer.from('VP8X').copy(buf, 12);
      const w = width - 1;
      const h = height - 1;
      buf[24] = w & 0xff;
      buf[25] = (w >> 8) & 0xff;
      buf[26] = (w >> 16) & 0xff;
      buf[27] = h & 0xff;
      buf[28] = (h >> 8) & 0xff;
      buf[29] = (h >> 16) & 0xff;
      return buf;
    };

    const bigJpeg = makeJpeg(8000, 6000);
    expect(() => safeImageSize(bigJpeg)).toThrow(ImagePixelLimitError);
    expect(safeImageSize(bigJpeg, { maxPixels: Infinity })).toEqual({
      width: 8000,
      height: 6000,
      type: 'jpg',
    });
    expect(() => safeImageSize(makeJpeg(1000, 1000), { maxPixels: 500_000 })).toThrow(
      ImagePixelLimitError,
    );

    const bigWebp = makeWebpVp8x(8000, 6000);
    expect(() => safeImageSize(bigWebp)).toThrow(ImagePixelLimitError);
    expect(safeImageSize(bigWebp, { maxPixels: 50_000_000 })).toEqual({
      width: 8000,
      height: 6000,
      type: 'webp',
    });
    expect(() => safeImageSize(makeWebpVp8x(1000, 1000), { maxPixels: 500_000 })).toThrow(
      ImagePixelLimitError,
    );
  });
});
