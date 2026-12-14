import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { config } from 'src/config';
import { AdminGuard } from 'src/provider/auth/auth.guard';
import { SeriesProvider } from 'src/provider/series/series.provider';
import { ApiToken } from 'src/provider/swagger/token';
import {
  CreateSeriesDto,
  SeriesStatus,
  SetSeriesItemsDto,
  UpdateSeriesDto,
} from 'src/types/series.dto';

@ApiTags('series')
@ApiToken
@UseGuards(...AdminGuard)
@Controller('/api/admin/series')
export class SeriesController {
  constructor(private readonly seriesProvider: SeriesProvider) {}

  private parseId(rawId: string): number {
    const parsed = parseInt(String(rawId || ''), 10);
    if (!Number.isFinite(parsed) || parsed <= 0 || String(parsed) !== String(rawId).trim()) {
      throw new BadRequestException(`Invalid series ID: ${rawId}`);
    }
    return parsed;
  }

  private assertNotDemo() {
    if (config?.demo == true || config?.demo == 'true') {
      throw new HttpException('Demo mode does not permit modifying series', HttpStatus.UNAUTHORIZED);
    }
  }

  @Get('/')
  async list(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('status') status?: SeriesStatus | 'all',
    @Query('keyword') keyword?: string,
  ) {
    const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
    const sizeRaw = parseInt(String(pageSize ?? '20'), 10);
    const sizeNum = Number.isNaN(sizeRaw) ? 20 : sizeRaw === -1 ? -1 : Math.min(Math.max(sizeRaw, 1), 100);
    const data = await this.seriesProvider.listAdmin({
      page: pageNum,
      pageSize: sizeNum,
      status,
      keyword,
    });
    return {
      statusCode: 200,
      data,
    };
  }

  @Post('/')
  async create(@Body() body: CreateSeriesDto) {
    this.assertNotDemo();
    const data = await this.seriesProvider.create(body);
    return {
      statusCode: 200,
      data,
    };
  }

  @Get('/:id')
  async getOne(@Param('id') id: string) {
    const seriesId = this.parseId(id);
    const data = await this.seriesProvider.getByIdAdmin(seriesId);
    if (!data) {
      throw new HttpException(`Series ${seriesId} not found`, HttpStatus.NOT_FOUND);
    }
    return {
      statusCode: 200,
      data,
    };
  }

  @Patch('/:id')
  async update(@Param('id') id: string, @Body() body: UpdateSeriesDto) {
    this.assertNotDemo();
    const seriesId = this.parseId(id);
    const data = await this.seriesProvider.update(seriesId, body);
    return {
      statusCode: 200,
      data,
    };
  }

  @Delete('/:id')
  async remove(@Param('id') id: string) {
    this.assertNotDemo();
    const seriesId = this.parseId(id);
    const data = await this.seriesProvider.remove(seriesId);
    return {
      statusCode: 200,
      data,
    };
  }

  @Put('/:id/items')
  async replaceItems(@Param('id') id: string, @Body() body: SetSeriesItemsDto) {
    this.assertNotDemo();
    const seriesId = this.parseId(id);
    const data = await this.seriesProvider.replaceItems(
      seriesId,
      body?.expectedVersion,
      body?.articleIds || [],
    );
    return {
      statusCode: 200,
      data,
    };
  }
}
