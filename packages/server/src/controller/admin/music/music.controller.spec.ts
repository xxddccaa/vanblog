import { BadRequestException } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { config } from 'src/config';
import { ADMIN_UPLOAD_LIMITS } from 'src/utils/uploadLimits';
import {
  isValidAudioBuffer,
  MUSIC_PLAYLIST_ITEM_MAX_LENGTH,
  MUSIC_PLAYLIST_MAX_ITEMS,
  MusicController,
} from './music.controller';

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

  it('validates updatePlaylist payloads and rejects invalid types, lengths, or out-of-bounds indices with 400', async () => {
    const settingProvider = {
      getMusicSetting: jest.fn().mockResolvedValue({
        enabled: true,
        volume: 50,
        currentPlaylist: [],
        currentIndex: 0,
      }),
      updateMusicSetting: jest.fn().mockImplementation(async (next) => next),
    };
    const isrProvider = {
      activeAll: jest.fn(),
    };
    const controller = new MusicController({} as any, settingProvider as any, isrProvider as any);

    const invalidPayloads: unknown[] = [
      null,
      undefined,
      'not-an-object',
      ['track-1'],
      {},
      { playlist: 'not-an-array' },
      { playlist: [123] },
      { playlist: [''] },
      { playlist: ['   '] },
      { playlist: ['bad\0sign'] },
      { playlist: ['a'.repeat(MUSIC_PLAYLIST_ITEM_MAX_LENGTH + 1)] },
      { playlist: Array.from({ length: MUSIC_PLAYLIST_MAX_ITEMS + 1 }, (_, i) => `track-${i}`) },
      { playlist: ['track-1'], currentIndex: -1 },
      { playlist: ['track-1'], currentIndex: 1 },
      { playlist: ['track-1'], currentIndex: 0.5 },
      { playlist: ['track-1'], currentIndex: '0' },
      { playlist: [], currentIndex: 1 },
    ];

    for (const payload of invalidPayloads) {
      await expect(controller.updatePlaylist(payload as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(settingProvider.updateMusicSetting).not.toHaveBeenCalled();

    // Valid playlist payload with an extra undeclared field remains compatible.
    const okRes = await controller.updatePlaylist({
      playlist: ['track-1', 'track-2'],
      currentIndex: 1,
      source: 'admin-ui',
    } as any);
    expect(okRes.statusCode).toBe(200);
    expect(settingProvider.updateMusicSetting).toHaveBeenCalledWith(
      expect.objectContaining({
        currentPlaylist: ['track-1', 'track-2'],
        currentIndex: 1,
      }),
    );

    // Clearing the playlist with omitted currentIndex resets index to 0.
    const emptyRes = await controller.updatePlaylist({ playlist: [] });
    expect(emptyRes.statusCode).toBe(200);
    expect(settingProvider.updateMusicSetting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        currentPlaylist: [],
        currentIndex: 0,
      }),
    );
  });
});
