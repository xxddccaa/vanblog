import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import { isValidAudioBuffer, MusicController } from './music.controller';

describe('isValidAudioBuffer', () => {
  it('accepts valid magic headers for supported audio formats', () => {
    expect(isValidAudioBuffer(Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1'), '.mp3')).toBe(
      true,
    );
    expect(isValidAudioBuffer(Buffer.from([0xff, 0xfb, 0x90, 0x00]), '.mp3')).toBe(true);
    expect(isValidAudioBuffer(Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'latin1'), '.wav')).toBe(
      true,
    );
    expect(isValidAudioBuffer(Buffer.from('OggS\x00\x02\x00\x00', 'latin1'), '.ogg')).toBe(true);
    expect(isValidAudioBuffer(Buffer.from('fLaC\x00\x00\x00\x22', 'latin1'), '.flac')).toBe(true);
    expect(
      isValidAudioBuffer(
        Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]),
        '.m4a',
      ),
    ).toBe(true);
  });

  it('rejects spoofed, mismatched, or truncated audio buffers', () => {
    expect(isValidAudioBuffer(Buffer.from('<script>alert(1)</script>', 'utf8'), '.mp3')).toBe(
      false,
    );
    expect(isValidAudioBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47]), '.mp3')).toBe(false);
    expect(isValidAudioBuffer(Buffer.from('RIFF\x24\x00\x00\x00WEBPxxxx', 'latin1'), '.wav')).toBe(
      false,
    );
    expect(
      isValidAudioBuffer(
        Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]),
        '.m4a',
      ),
    ).toBe(false);
    expect(isValidAudioBuffer(Buffer.from('OggS\x00\x02', 'latin1'), '.mp3')).toBe(false);
    expect(isValidAudioBuffer(Buffer.from([0xff, 0xff, 0xff, 0xff]), '.mp3')).toBe(false);
    expect(isValidAudioBuffer(Buffer.alloc(2), '.mp3')).toBe(false);
  });
});

describe('MusicController', () => {
  const originalDemo = config.demo;

  afterEach(() => {
    config.demo = originalDemo;
    jest.clearAllMocks();
  });

  it('clamps oversized admin music pagination before querying the provider', async () => {
    const staticProvider = {
      getByOption: jest.fn().mockResolvedValue({ total: 0, data: [] }),
    };
    const controller = new MusicController(staticProvider as any, {} as any, {} as any);

    await controller.getByOption('0' as any, '999' as any);

    expect(staticProvider.getByOption).toHaveBeenCalledWith({
      page: 1,
      pageSize: 100,
      staticType: 'music',
      view: 'public',
    });
  });

  it('accepts valid audio extensions and magic headers from the sanitized basename and forwards the upload', async () => {
    const staticProvider = {
      upload: jest.fn().mockResolvedValue({ src: '/static/music/demo.mp3', isNew: true }),
    };
    const isrProvider = {
      activeAll: jest.fn(),
    };
    const controller = new MusicController(staticProvider as any, {} as any, isrProvider as any);

    const result = await controller.upload({
      originalname: '../../../tmp/demo.mp3',
      buffer: Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1'),
    } as any);

    expect(staticProvider.upload).toHaveBeenCalled();
    expect(result).toEqual({
      statusCode: 200,
      data: { src: '/static/music/demo.mp3', isNew: true },
    });
  });

  it('rejects non-audio content disguised with an allowed audio extension', async () => {
    const staticProvider = {
      upload: jest.fn(),
    };
    const isrProvider = {
      activeAll: jest.fn(),
    };
    const controller = new MusicController(staticProvider as any, {} as any, isrProvider as any);

    const result = await controller.upload({
      originalname: 'fake.mp3',
      buffer: Buffer.from('<html>not audio</html>', 'utf8'),
    } as any);

    expect(result).toEqual({
      statusCode: 400,
      message: '文件内容不是有效的音频文件',
    });
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('blocks music uploads in demo mode', async () => {
    config.demo = true;
    const staticProvider = {
      upload: jest.fn(),
    };
    const isrProvider = {
      activeAll: jest.fn(),
    };
    const controller = new MusicController(staticProvider as any, {} as any, isrProvider as any);

    const result = await controller.upload({
      originalname: 'demo.mp3',
      buffer: Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'latin1'),
    } as any);

    expect(result).toEqual({
      statusCode: 401,
      message: '演示站禁止上传音乐！',
    });
    expect(staticProvider.upload).not.toHaveBeenCalled();
  });

  it('configures explicit multer fileSize and single-file limits on music uploads', () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      MusicController.prototype.upload,
    );
    expect(Array.isArray(interceptors)).toBe(true);
    const instance = new interceptors[0]();
    expect(instance.multer.limits).toEqual(
      expect.objectContaining({
        fileSize: ADMIN_UPLOAD_LIMITS.music.fileSize,
        files: 1,
      }),
    );
  });
});
