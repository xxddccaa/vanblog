import { execFileSync } from 'node:child_process';

describe('watermark', () => {
  it('adds a watermark with the current Jimp API and preserves PNG output', async () => {
    const output = execFileSync(
      process.execPath,
      [
        '-r',
        'ts-node/register',
        '-e',
        `
          const { Jimp, JimpMime } = require('jimp');
          const { addWaterMarkToIMG } = require('./src/provider/static/watermark');
          (async () => {
            const source = await new Jimp({
              width: 640,
              height: 320,
              color: 0x336699ff,
            }).getBuffer(JimpMime.png);
            const result = await addWaterMarkToIMG(source, 'VanBlog');
            process.stdout.write(result.subarray(0, 8).toString('hex'));
          })().catch((error) => {
            console.error(error);
            process.exit(1);
          });
        `,
      ],
      {
        cwd: process.cwd(),
        encoding: 'utf8',
        timeout: 15000,
      },
    );

    expect(output).toBe('89504e470d0a1a0a');
  });

  it('caches the watermark font, resets rejected loads, rejects oversized images, and clamps yMargin using height', async () => {
    const makePngHeader = (width: number, height: number) => {
      const buf = Buffer.alloc(24);
      Buffer.from('89504e470d0a1a0a', 'hex').copy(buf);
      Buffer.from('IHDR').copy(buf, 12);
      buf.writeUInt32BE(width, 16);
      buf.writeUInt32BE(height, 20);
      return buf;
    };

    const loadFont = jest
      .fn()
      .mockRejectedValueOnce(new Error('font read failed'))
      .mockResolvedValue({ name: 'cached-font' });
    const composite = jest.fn(function (this: any) {
      return this;
    });
    const getBuffer = jest.fn().mockResolvedValue(Buffer.from('png-out'));
    let readWidth = 1000;
    let readHeight = 200;

    class MockJimp {
      bitmap: { width: number; height: number };
      constructor(opts: { width: number; height: number }) {
        this.bitmap = { width: opts.width, height: opts.height };
      }
      print = jest.fn();
      color = jest.fn();
      composite = composite;
      getBuffer = getBuffer;
      static read = jest.fn(async () => new MockJimp({ width: readWidth, height: readHeight }));
    }

    await jest.isolateModulesAsync(async () => {
      jest.doMock('jimp', () => ({
        BlendMode: { SRC_OVER: 'srcOver' },
        Jimp: MockJimp,
        JimpMime: { png: 'image/png', jpeg: 'image/jpeg', bmp: 'image/bmp' },
        loadFont,
      }));
      const { addWaterMarkToIMG } = require('./watermark');

      await expect(addWaterMarkToIMG(makePngHeader(6000, 5000), 'VanBlog')).rejects.toThrow(
        'exceeds maximum limit',
      );
      expect(MockJimp.read).not.toHaveBeenCalled();

      await expect(addWaterMarkToIMG(makePngHeader(1000, 200), 'VanBlog')).rejects.toThrow(
        'font read failed',
      );

      await addWaterMarkToIMG(makePngHeader(1000, 200), 'VanBlog');
      expect(composite).toHaveBeenLastCalledWith(
        expect.anything(),
        1000 - 500 - 50,
        Math.max(0, 200 - 150 - 10),
        expect.anything(),
      );

      readWidth = 200;
      readHeight = 100;
      await addWaterMarkToIMG(makePngHeader(200, 100), 'VanBlog');
      expect(composite).toHaveBeenLastCalledWith(expect.anything(), 0, 0, expect.anything());
      expect(loadFont).toHaveBeenCalledTimes(2);
    });
  });
});
