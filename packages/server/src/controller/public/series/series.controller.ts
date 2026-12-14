import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SeriesProvider } from 'src/provider/series/series.provider';

@ApiTags('public-series')
@Controller('/api/public')
export class PublicSeriesController {
  constructor(private readonly seriesProvider: SeriesProvider) {}

  @Get('/series')
  async listSeries() {
    const items = await this.seriesProvider.getPublicSeriesList();
    return {
      statusCode: 200,
      data: {
        items,
        total: items.length,
      },
    };
  }

  @Get('/series/:slug')
  async getSeriesBySlug(@Param('slug') slug: string) {
    const series = await this.seriesProvider.getPublicSeriesBySlug(slug);
    if (!series) {
      throw new NotFoundException(`Series "${slug}" not found`);
    }
    return {
      statusCode: 200,
      data: {
        series,
      },
    };
  }

  @Get('/series/:slug/items')
  async listSeriesItems(
    @Param('slug') slug: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '50',
  ) {
    const pageNum = Math.max(1, parseInt(String(page || '1'), 10) || 1);
    const sizeNum = Math.min(Math.max(parseInt(String(pageSize || '50'), 10) || 50, 1), 100);
    const result = await this.seriesProvider.getPublicSeriesItems(slug, {
      page: pageNum,
      pageSize: sizeNum,
    });
    if (!result) {
      throw new NotFoundException(`Series "${slug}" not found`);
    }
    return {
      statusCode: 200,
      data: {
        ...result,
        page: pageNum,
        pageSize: sizeNum,
      },
    };
  }

  @Get('/article/:id/series')
  async getArticleSeries(@Param('id') id: string) {
    const series = await this.seriesProvider.getPublicArticleSeriesNav(id);
    return {
      statusCode: 200,
      data: {
        series,
      },
    };
  }
}
