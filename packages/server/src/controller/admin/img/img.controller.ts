import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import * as path from 'path';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { SearchStaticOption } from 'src/types/setting.dto';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { StaticProvider } from 'src/provider/static/static.provider';
import { config } from 'src/config';
import { ZodValidationPipe } from 'src/pipe/zod-validation.pipe';
import {
  deleteOrphanImagesSchema,
  type DeleteOrphanImagesInput,
} from 'src/types/validation.schemas';
import { isTrue } from 'src/utils/isTrue';
import { ApiToken } from 'src/provider/swagger/token';
import { createAdminUploadMulterOptions } from 'src/utils/uploadLimits';

@ApiTags('img')
@UseGuards(...AdminGuard)
@ApiToken
@Controller('/api/admin/img')
export class ImgController {
  constructor(private readonly staticProvider: StaticProvider) {}

  private normalizePositiveInt(value: string | number | undefined, fallback: number, max: number) {
    const parsed = parseInt(String(value ?? ''), 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return fallback;
    }
    return Math.min(parsed, max);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', createAdminUploadMulterOptions('img')))
  async upload(
    @UploadedFile() file: any,
    @Query('favicon') favicon?: string,
    @Query('waterMarkText') waterMarkText?: string,
    @Query('withWaterMark') withWaterMark?: string,
    @Query('skipCompress') skipCompress?: string,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止上传图片！',
      };
    }
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('缺少上传文件');
    }
    let isFavicon = false;
    if (favicon && favicon == 'true') {
      isFavicon = true;
    }
    // 只有这里开启水印，并且设置里也开启水印，才能触发水印，双保险。避免后台某些表单上传图片也触发了水印。
    const updateConfig = {
      withWaterMark: isTrue(withWaterMark),
      waterMarkText,
      skipCompress: isTrue(skipCompress),
    };
    const res = await this.staticProvider.upload(file, 'img', isFavicon, undefined, updateConfig);
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Get('all')
  async getAll() {
    const res = await this.staticProvider.getAll('img', 'public');
    return {
      statusCode: 200,
      data: res,
    };
  }

  @Post('scan')
  async scanImgsOfArticles() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.staticProvider.scanLinksOfArticles();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Post('export')
  async exportAllImgs() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.staticProvider.exportAllImg();
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('export/download')
  async downloadImgExport(@Query('name') name: string, @Res() res: Response) {
    const filePath = this.staticProvider.resolveImgExportFile(name);
    if (!filePath) {
      throw new NotFoundException();
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.download(filePath, path.basename(filePath));
  }
  @Get('orphans')
  async findOrphans() {
    const data = await this.staticProvider.findOrphanImages();
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('orphans/delete')
  async deleteOrphans(
    @Body(new ZodValidationPipe(deleteOrphanImagesSchema)) body: DeleteOrphanImagesInput,
  ) {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止删除图片！',
      };
    }
    const signs = Array.isArray(body?.signs) ? body.signs : [];
    const data = await this.staticProvider.deleteOrphanImages(signs);
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/all/delete')
  async deleteALL() {
    if (config?.demo == true || config?.demo == 'true') {
      return {
        statusCode: 401,
        message: '演示站禁止修改此项！',
      };
    }
    const res = await this.staticProvider.deleteAllIMG();
    return {
      statusCode: 200,
      data: res,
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
    return {
      statusCode: 200,
      data: res,
    };
  }
  @Get('')
  async getByOption(
    @Query('page') page: number,
    @Query('pageSize') pageSize = 5,
    @Query('search') search?: string,
    @Query('storageType') storageType?: string,
  ) {
    const normalizedStorageType =
      storageType === 'local' || storageType === 'picgo' ? storageType : undefined;
    const option: SearchStaticOption = {
      page: this.normalizePositiveInt(page, 1, 100000),
      pageSize: this.normalizePositiveInt(pageSize, 5, 100),
      staticType: 'img',
      view: 'public',
      search: typeof search === 'string' && search.trim() ? search.trim() : undefined,
      storageType: normalizedStorageType,
    };
    const data = await this.staticProvider.getByOption(option);
    return {
      statusCode: 200,
      data,
    };
  }
}
