import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Put,
  Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { StaticProvider } from 'src/provider/static/static.provider';
import { SettingProvider } from 'src/provider/setting/setting.provider';
import { config } from 'src/config';
import { ApiToken } from 'src/provider/swagger/token';
import { MusicSetting } from 'src/types/setting.dto';
import { ISRProvider } from 'src/provider/isr/isr.provider';
import { splitSafeUploadFileName } from 'src/utils/uploadFileName';
import { createAdminUploadMulterOptions } from 'src/utils/uploadLimits';

const ALLOWED_AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac'];
export const MUSIC_PLAYLIST_MAX_ITEMS = 500;
export const MUSIC_PLAYLIST_ITEM_MAX_LENGTH = 512;
const ALLOWED_M4A_BRANDS = new Set([
  'M4A ',
  'M4B ',
  'M4P ',
  'isom',
  'iso2',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'qt  ',
  'dash',
]);

function isValidMp3Buffer(buffer: Buffer): boolean {
  if (buffer.length >= 3 && buffer.slice(0, 3).toString('latin1') === 'ID3') {
    return true;
  }
  // Raw MPEG audio frame sync header without an ID3v2 tag.
  return (
    buffer.length >= 4 &&
    buffer[0] === 0xff &&
    (buffer[1] & 0xe0) === 0xe0 &&
    (buffer[1] & 0x18) !== 0x08 &&
    (buffer[1] & 0x06) !== 0x00 &&
    (buffer[2] & 0xf0) !== 0xf0 &&
    (buffer[2] & 0x0c) !== 0x0c
  );
}

function isValidWavBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.slice(0, 4).toString('latin1') === 'RIFF' &&
    buffer.slice(8, 12).toString('latin1') === 'WAVE'
  );
}

function isValidOggBuffer(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.slice(0, 4).toString('latin1') === 'OggS';
}

function isValidFlacBuffer(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.slice(0, 4).toString('latin1') === 'fLaC';
}

function isValidM4aBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.slice(4, 8).toString('latin1') === 'ftyp' &&
    ALLOWED_M4A_BRANDS.has(buffer.slice(8, 12).toString('latin1'))
  );
}

// Validate magic bytes so disguised non-audio payloads cannot bypass extension checks.
export function isValidAudioBuffer(buffer: Buffer, extension?: string): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < 3) {
    return false;
  }
  switch (extension?.toLowerCase()) {
    case '.mp3':
      return isValidMp3Buffer(buffer);
    case '.wav':
      return isValidWavBuffer(buffer);
    case '.ogg':
      return isValidOggBuffer(buffer);
    case '.flac':
      return isValidFlacBuffer(buffer);
    case '.m4a':
      return isValidM4aBuffer(buffer);
    case undefined:
    case '':
      return (
        isValidMp3Buffer(buffer) ||
        isValidWavBuffer(buffer) ||
        isValidOggBuffer(buffer) ||
        isValidFlacBuffer(buffer) ||
        isValidM4aBuffer(buffer)
      );
    default:
      return false;
  }
}

@ApiTags('music')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/music')
export class MusicController {
  constructor(
    private readonly staticProvider: StaticProvider,
    private readonly settingProvider: SettingProvider,
    private readonly isrProvider: ISRProvider,
  ) {}

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', createAdminUploadMulterOptions('music')))
  async upload(@UploadedFile() file: any) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止上传音乐！',
      };
    }
    if (!file?.originalname) {
      return {
        statusCode: 400,
        message: '文件名非法',
      };
    }
    // 处理文件名编码问题
    try {
      // 确保文件名是正确的 UTF-8 编码
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    } catch (error) {
      // 如果编码转换失败，保持原文件名
      console.warn('文件名编码转换失败:', error);
    }

    // 验证文件类型
    const { extension } = splitSafeUploadFileName(file.originalname);
    const fileExtension = extension ? `.${extension}` : '';

    if (!ALLOWED_AUDIO_EXTENSIONS.includes(fileExtension)) {
      return {
        statusCode: 400,
        message: '不支持的音频格式，仅支持 MP3、WAV、OGG、M4A、FLAC 格式',
      };
    }

    if (!isValidAudioBuffer(file.buffer, fileExtension)) {
      return {
        statusCode: 400,
        message: '文件内容不是有效的音频文件',
      };
    }

    const res = await this.staticProvider.upload(file, 'music');
    this.isrProvider.activeAll('上传音乐触发增量渲染！');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Get('all')
  async getAll() {
    const res = await this.staticProvider.getAll('music', 'public');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Get('')
  async getByOption(@Query('page') page: number, @Query('pageSize') pageSize = 10) {
    const data = await this.staticProvider.getByOption({
      page: this.normalizePositiveInt(page, 1, 100000),
      pageSize: this.normalizePositiveInt(pageSize, 10, 100),
      staticType: 'music',
      view: 'public',
    });
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/:sign')
  async delete(@Param('sign') sign: string) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.staticProvider.deleteOneBySign(sign);
    this.isrProvider.activeAll('删除音乐触发增量渲染！');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Get('setting')
  async getMusicSetting() {
    const res = await this.settingProvider.getMusicSetting();
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Put('setting')
  async updateMusicSetting(@Body() body: Partial<MusicSetting>) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.settingProvider.updateMusicSetting(body);
    await this.isrProvider.activeAll('更新音乐设置触发增量渲染！');
    return {
      statusCode: 200,
      data: res,
    };
  }

  private validatePlaylistPayload(body: unknown): { playlist: string[]; currentIndex: number } {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('Request body must be a JSON object');
    }

    const payload = body as Record<string, unknown>;
    if (!Array.isArray(payload.playlist)) {
      throw new BadRequestException('Playlist must be an array of strings');
    }
    if (payload.playlist.length > MUSIC_PLAYLIST_MAX_ITEMS) {
      throw new BadRequestException(
        `Playlist cannot exceed ${MUSIC_PLAYLIST_MAX_ITEMS} items`,
      );
    }

    const playlist: string[] = [];
    for (const item of payload.playlist) {
      if (typeof item !== 'string') {
        throw new BadRequestException('Each playlist entry must be a non-empty string');
      }
      const trimmed = item.trim();
      if (!trimmed || item.length > MUSIC_PLAYLIST_ITEM_MAX_LENGTH || item.includes('\0')) {
        throw new BadRequestException(
          `Each playlist entry must be a non-empty string within ${MUSIC_PLAYLIST_ITEM_MAX_LENGTH} characters`,
        );
      }
      playlist.push(trimmed);
    }

    let currentIndex = 0;
    if (payload.currentIndex !== undefined && payload.currentIndex !== null) {
      if (
        typeof payload.currentIndex !== 'number' ||
        !Number.isInteger(payload.currentIndex) ||
        payload.currentIndex < 0
      ) {
        throw new BadRequestException('currentIndex must be a non-negative integer');
      }
      if (playlist.length === 0 && payload.currentIndex !== 0) {
        throw new BadRequestException('currentIndex must be 0 when playlist is empty');
      }
      if (playlist.length > 0 && payload.currentIndex >= playlist.length) {
        throw new BadRequestException('currentIndex is out of range for the provided playlist');
      }
      currentIndex = payload.currentIndex;
    }

    return { playlist, currentIndex };
  }

  @Post('playlist/update')
  async updatePlaylist(@Body() body: { playlist: string[]; currentIndex?: number }) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }

    const { playlist, currentIndex } = this.validatePlaylistPayload(body);

    const currentSetting = await this.settingProvider.getMusicSetting();
    const updatedSetting = {
      ...currentSetting,
      currentPlaylist: playlist,
      currentIndex,
    };

    const res = await this.settingProvider.updateMusicSetting(updatedSetting);
    await this.isrProvider.activeAll('更新音乐播放列表触发增量渲染！');
    return {
      statusCode: 200,
      data: res,
    };
  }
}
